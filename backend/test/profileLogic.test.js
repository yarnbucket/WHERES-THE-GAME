import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const html=fs.readFileSync(new URL("../../app.html",import.meta.url),"utf8");
const playerInterfacePatch=fs.readFileSync(new URL("../../wtg-player-interface-patch.js",import.meta.url),"utf8");
const resolveRoute=fs.readFileSync(new URL("../src/routes/resolve.js",import.meta.url),"utf8");
const indexHtml=fs.readFileSync(new URL("../../index.html",import.meta.url),"utf8");
const manifest=JSON.parse(fs.readFileSync(new URL("../../manifest.webmanifest",import.meta.url),"utf8"));
const serviceWorker=fs.readFileSync(new URL("../../sw.js",import.meta.url),"utf8");

function functionSource(name){
  const start=html.indexOf(`function ${name}(`);
  assert.notEqual(start,-1,`${name} should exist`);
  const bodyStart=html.indexOf("{",start);
  let depth=0;
  for(let i=bodyStart;i<html.length;i++){
    if(html[i]==="{")depth++;
    if(html[i]==="}"&&--depth===0)return html.slice(start,i+1);
  }
  throw new Error(`Could not parse ${name}`);
}

test("HATE games are hidden unless the matchup also includes a LOVE team",()=>{
  const context={
    profileAffinity(game){return game.affinity}
  };
  vm.createContext(context);
  vm.runInContext(functionSource("profileAllowsGame"),context);

  assert.equal(context.profileAllowsGame({affinity:{love:false,hate:false}}),true);
  assert.equal(context.profileAllowsGame({affinity:{love:true,hate:false}}),true);
  assert.equal(context.profileAllowsGame({affinity:{love:false,hate:true}}),false);
  assert.equal(context.profileAllowsGame({affinity:{love:true,hate:true}}),true);
});

test("shared schedule filter applies viewing mode and profile rules",()=>{
  const source=functionSource("filterGamesForViewingMode");
  assert.match(source,/filter\(viewingModeMatches\)/);
  assert.match(source,/filter\(profileAllowsGame\)/);
});

test("daily schedule keeps college football on the selected Eastern date",()=>{
  const context=vm.createContext({
    EASTERN_TZ:"America/New_York", viewingModeMatches:()=>true, profileAllowsGame:()=>true,
    lastUnfilteredProfileGames:[]
  });
  for(const name of ["toApiDate","filterGamesForViewingMode","sortWhatsOnGames"]){
    vm.runInContext(functionSource(name),context);
  }
  const games=[
    {id:"sunday-night",_sportKey:"ncaaf",startTime:"2026-12-21T03:00Z"},
    {id:"saturday-night",_sportKey:"ncaaf",startTime:"2026-12-20T01:00Z"},
    {id:"sunday-afternoon",_sportKey:"nfl",startTime:"2026-12-20T18:00Z"},
    {id:"monday-midnight",_sportKey:"ncaaf",startTime:"2026-12-21T05:00Z"},
    {id:"january-bowl",_sportKey:"ncaaf",startTime:"2027-01-02T21:30Z"},
    {id:"undated",_sportKey:"ncaaf",startTime:null}
  ];
  const filtered=context.filterGamesForViewingMode(games,"20261220");
  const sorted=context.sortWhatsOnGames(filtered,"time");
  assert.deepEqual(Array.from(sorted,game=>game.id),["sunday-afternoon","sunday-night","undated"]);
  assert.equal(context.filterGamesForViewingMode(games).length,games.length);
});

test("profile schema and settings include the full preference foundation",()=>{
  for(const token of ["provider","viewingMode","visibleSports","notifications","profileAlertsEnabled","profileConfirmedOnly","profileRivalryAlerts"]){
    assert.match(html,new RegExp(token));
  }
  assert.match(functionSource("activateProfile"),/applyProfilePreferences/);
});

test("team picker has only mutually exclusive LOVE and HATE choices",()=>{
  assert.match(html,/id="teamPickerSearch"/);
  assert.match(html,/data-team-choice="love"/);
  assert.match(html,/data-team-choice="hate"/);
  assert.match(functionSource("setTeamPreference"),/p\[opposite\]=p\[opposite\]\.filter/);
});

test("compact profile controls require explicit loading and expose preference counts",()=>{
  assert.match(html,/id="loadProfileBtn"/);
  assert.doesNotMatch(html,/id="renameProfileBtn"/);
  assert.doesNotMatch(html,/id="duplicateProfileBtn"/);
  for(const id of ["teamPreferenceCount","favoriteSportCount","visibleSportCount","selectedDateGamesCount","loveGamesCount","favoriteGamesCount","hiddenHateGamesCount"]){
    assert.match(html,new RegExp(`id="${id}"`));
  }
});

test("only valid Top 25 rankings are displayed",()=>{
  const context={};vm.createContext(context);vm.runInContext(functionSource("numericRank"),context);
  assert.equal(context.numericRank(1),1);
  assert.equal(context.numericRank("#25"),25);
  assert.equal(context.numericRank(26),null);
  assert.equal(context.numericRank("#99"),null);
});

test("profiles can apply verified LOVE-team colors with a default fallback",()=>{
  assert.match(html,/id="cardThemeOptions"/);
  assert.match(html,/function lovedTeamCardPalette/);
  assert.match(html,/\.game-card\.loved-team-colors/);
  for(const color of ["#27251F","#FDB827","#FFFFFF"])assert.match(html,new RegExp(color,"i"));
  assert.match(playerInterfacePatch,/\.game-card\.loved-team-colors[\s\S]*background:[^;]+!important/);
  assert.match(playerInterfacePatch,/\.game-card\.loved-team-colors \.card-top[\s\S]*!important/);
  assert.match(html,/function hydrateLoveTeamPalettes/);
});

test("What's On sorts LOVE games before its pro and college hierarchy",()=>{
  const source=functionSource("sortByPreferences");
  assert.ok(source.indexOf("affinityA.love!==affinityB.love")<source.indexOf("whatsOnGroup(a)-whatsOnGroup(b)"));
});

test("matchup links and favorites use stable composite game identities",()=>{
  assert.match(html,/function gameIdentityKey/);
  assert.match(html,/data-game-key=/);
  assert.match(html,/currentGames\.find\(item=>gameIdentityKey\(item\)===key\)/);
  assert.doesNotMatch(html,/const index=cards\.indexOf\(card\)/);
});

test("Schedule provides a rolling seven-day LOVE-team view",()=>{
  assert.match(html,/data-schedule-view="week"/);
  assert.match(html,/function loadLoveWeek/);
  assert.match(html,/\/resolve\/love-schedule/);
  assert.match(html,/Next 7 Days/);
});

test("MLB schedule uses official status and TV broadcast enrichment",()=>{
  assert.match(resolveRoute,/competition\?\.status\?\.type\?\.description/);
  assert.match(resolveRoute,/statsapi\.mlb\.com\/api\/v1\/schedule/);
  assert.match(resolveRoute,/function enrichMlbGames/);
  assert.match(resolveRoute,/item\?\.type === "TV"/);
});

test("WTG exposes an installable PWA shell",()=>{
  assert.match(indexHtml,/rel="manifest"/);
  assert.match(html,/id="installAppBtn"/);
  assert.match(html,/beforeinstallprompt/);
  assert.match(html,/serviceWorker\.register\("\.\/sw\.js"\)/);
  assert.equal(manifest.display,"standalone");
  assert.ok(manifest.icons.some(icon=>icon.sizes==="192x192"));
  assert.ok(manifest.icons.some(icon=>icon.sizes==="512x512"));
  assert.match(serviceWorker,/wtg-shell-0\.1H9g/);
});

test("at 2 PM What's On counts exactly the televised games it displays",()=>{
  const clock=new Date("2026-12-05T14:00:00-05:00");
  const gamesList={innerHTML:"",querySelectorAll:()=>[],querySelector(selector){
    if(selector!==".whats-count")return null;
    const count=this.innerHTML.match(/class="whats-count"(?: hidden)?>(\d+)</);
    return count?{textContent:count[1]}:null;
  }};
  const context={getCurrentServerTime:()=>clock,gamesList,lastWhatsOnMarkup:null,lastWhatsOnSection:null,
    selectedSport:"whats-on",scheduleView:"today",favoritesOnly:false,
    selectedViewingMode:"standard",scheduleTitle:{},whatsOnSort:"time",whatsOnView:"cards",showEspnPlus:true,
    filterGamesBySearch:games=>games,isTelevisedGame:game=>game.tv,
    getViewingSourceDisplay:game=>({channel:game.tv?"206":game.broadcast||"TBD"}),
    getStreamingServices:game=>/ESPN\+/.test(game.broadcast||"")?["ESPN+"]:[],
    isFavorite:game=>Boolean(game.starred),profileAffinity:game=>({love:Boolean(game.love)}),
    compactTeamNameObserver:{disconnect(){},observe(){}},
    renderGame:game=>`<article>${game.id}</article>`,directvNationalConflictKeys:()=>[],
    getGameSearchQuery:()=>"",document:{getElementById:()=>({addEventListener(){}})},
    updateDateMeta(){}};
  vm.createContext(context);
  for(const name of ["statusText","isCompletedGame","isLiveGame","remainingGames","remainingGameCount","sortWhatsOnGames","withoutEspnPlus","isEspnPlusOnly","collegeBadgeDivision","sportVisual","sportBadge","whatsOnListingType","renderWhatsOn"]){
    vm.runInContext(functionSource(name),context);
  }
  const game=(id,hour,status,tv=true)=>({id,startTime:`2026-12-05T${hour}:00:00-05:00`,status,tv});
  const games=[game("stale",12,"Scheduled"),game("live",12,"In Progress"),game("done",12,"Final"),
    game("future",15,"Scheduled"),game("stream",15,"Scheduled",false)];
  for(const sort of ["time","sport"]){
    context.whatsOnSort=sort;
    context.renderWhatsOn(games);
    assert.deepEqual([...gamesList.innerHTML.matchAll(/<article>(.*?)<\/article>/g)].map(match=>match[1]),["live","future"]);
    assert.equal(context.remainingGameCount(),2);
  }
  Object.assign(context,{VIEWING_MODES:{national:{label:"National"}},SPORT_CATALOG:[{id:"ncaaf",group:"Football"}],sportLabels:{ncaaf:"College Football"},formatTime:()=>"3 PM ET",
    gameIdentityKey:g=>g.id,escapeHtml:String,isFavorite:g=>g.starred,profileAffinity:g=>({love:g.love})});
  const streams=Array.from({length:15},(_,i)=>({...game("stream"+i,15,"Scheduled",false),_sportKey:"ncaaf",broadcast:"ESPN+"}));
  const abc={...game("abc",15,"Scheduled"),broadcast:"ABC, ESPN+"};
  const espn={...game("espn",15,"Scheduled"),broadcast:"ESPN, ESPN+"};
  context.renderWhatsOn([...streams,abc,espn]);
  assert.equal(context.remainingGameCount(),2);
  assert.match(gamesList.innerHTML,/15 games/);
  assert.equal((gamesList.innerHTML.match(/<details /g)||[]).length,1);
  streams[0].starred=true;
  streams[1].love=true;
  context.renderWhatsOn([...streams,abc,espn]);
  assert.equal(context.remainingGameCount(),4);
  assert.match(gamesList.innerHTML,/13 games/);
  context.showEspnPlus=false;
  context.renderWhatsOn([...streams,abc,espn]);
  assert.equal(context.remainingGameCount(),2);
  assert.doesNotMatch(gamesList.innerHTML,/<details /);
  assert.match(gamesList.innerHTML,/ESPN\+ OFF/);
  assert.match(gamesList.innerHTML,/>CH<\/span>/);
  context.showEspnPlus=true;
  context.selectedViewingMode="national";
  context.renderWhatsOn([...streams,abc,espn]);
  assert.equal(context.remainingGameCount(),2);
  assert.doesNotMatch(gamesList.innerHTML,/<details /);
  context.selectedViewingMode="standard";
  context.whatsOnView="compact";
  context.renderWhatsOn([streams[2],streams[3],{...streams[4],startTime:"2026-12-05T17:00:00-05:00"}]);
  assert.equal((gamesList.innerHTML.match(/class="espn-group-summary"/g)||[]).length,2);
  assert.match(gamesList.innerHTML,/ESPN\+<small>2 games<\/small>/);
  assert.match(gamesList.innerHTML,/ESPN\+<small>1 game<\/small>/);
  assert.match(gamesList.innerHTML,/class="compact-time">3 PM<\/span>/);


});

test("completion filters use feed values for structured game statuses",()=>{
  const context={getCurrentServerTime:()=>new Date("2026-12-05T14:00:00-05:00")};
  vm.createContext(context);
  for(const name of ["statusText","isCompletedGame","isLiveGame","remainingGames","activeOrFutureGames"]){
    vm.runInContext(functionSource(name),context);
  }
  const games=[
    {id:"scheduled",startTime:"2026-12-05T15:00:00-05:00",status:{type:{state:"pre",completed:false}}},
    {id:"live",startTime:"2026-12-05T12:00:00-05:00",status:{type:{state:"in",completed:false}}},
    {id:"done",status:{type:{completed:true}}},
    {id:"final",status:"Final/OT"},
    {id:"post",status:{type:{state:"post"}}}
  ];
  for(const filter of [context.remainingGames,context.activeOrFutureGames]){
    assert.deepEqual(filter(games).map(game=>game.id),["scheduled","live"]);
  }
});

test("open What's On allows live-status handoff, restores live games and removes finals",async()=>{
  const start=Date.parse("2026-12-05T12:00:00-05:00");
  let now=start-1000;
  let status="Scheduled";
  let fetches=0;
  let displayed=[];
  const game={id:"noon",_sportKey:"nfl",startTime:new Date(start).toISOString(),status};
  const context={
    selectedSport:"whats-on",scheduleView:"today",favoritesOnly:false,document:{hidden:false},
    navigator:{onLine:true},getCurrentServerTime:()=>new Date(now),lastWhatsOnClock:now,
    currentGames:[game],nextWhatsOnFetch:Infinity,whatsOnLoadGeneration:0,WHATS_ON_REFRESH_MS:60000,
    selectedDate:new Date(start),getVisibleSportIds:()=>["nfl"],SPORT_CATALOG:[{id:"nfl",live:true}],
    toApiDate:()=>"20261205",getActiveProfile:()=>({}),filterGamesForViewingMode:games=>games,
    fetchSportGamesForWhatsOn:async()=>{fetches++;return {sportKey:"nfl",games:[{...game,status}]};},
    selectedViewingMode:"standard",scheduleTitle:{},hideStatus(){},recordDailySportCount(){},gamesList:{querySelector:()=>null},
    renderWhatsOn(games){displayed=Array.from(context.remainingGames(games),game=>game.id);}
  };
  vm.createContext(context);
  for(const name of ["statusText","isLiveGame","isCompletedGame","remainingGames","tickWhatsOn","loadWhatsOn","updateWhatsOn"]){
    const source=functionSource(name);
    vm.runInContext((["loadWhatsOn","updateWhatsOn"].includes(name)?"async ":"")+source,context);
  }
  context.renderWhatsOn(context.currentGames);
  assert.deepEqual(displayed,["noon"]);
  now=start;
  context.tickWhatsOn();
  assert.deepEqual(displayed,["noon"]);
  for(const [label,expected] of [["In Progress",["noon"]],["Final",[]]]){
    status=label;
    context.nextWhatsOnFetch=0;
    context.document.hidden=true;
    context.tickWhatsOn();
    context.document.hidden=false;
    context.tickWhatsOn();
    context.tickWhatsOn();
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(displayed,expected);
  }
  assert.equal(fetches,2);
});

test("ESPN+ alone never supplies ESPN 206; an explicit simulcast still does",()=>{
  const context={NETWORK_ALIASES:[["ESPN",["ESPN"]],["SEC NETWORK",["SECN"]]],DIRECTV_NETWORK_MAP:{ESPN:"206","SEC NETWORK":"611"},
    usesPittsburghLineup:()=>true,TV_NETWORK_TOKENS:[],STREAMING_ONLY_TOKENS:["espn+","espn plus","secn+"]};
  vm.createContext(context);
  for(const name of ["withoutEspnPlus","withoutStreamingNetworkAliases","normalizeNetworkKey","getDirectvFallback","gameNetworkText","hasDirectvChannel","isStreamingOnlyGame","isTelevisedGame"]){
    vm.runInContext(functionSource(name),context);
  }
  for(const broadcast of ["ESPN+","ESPN Plus","SECN+"]){
    assert.equal(context.getDirectvFallback({broadcast}),null);
    assert.equal(context.isStreamingOnlyGame({broadcast}),true);
    assert.equal(context.isTelevisedGame({broadcast}),false);
  }
  for(const broadcast of ["ESPN","ESPN+, ESPN","ESPN / ESPN+"]){
    assert.equal(context.getDirectvFallback({broadcast}).channel,"206");
    assert.equal(context.isTelevisedGame({broadcast}),true);
  }
});

test("live score display preserves zeros and omits missing scores",()=>{
  const context=vm.createContext({});
  vm.runInContext(functionSource("liveScore"),context);
  for(const [input,expected] of [[0,"0"],["21","21"],[{displayValue:"7"},"7"],[{value:0},"0"],[null,""],["",""],[{},""]]){
    assert.equal(context.liveScore(input),expected);
  }
  const source=functionSource("renderGame");
  assert.match(source,/live=!isCompletedGame\(game\)&&isLiveGame\(game\)/);
  assert.match(source,/awayScore!==""&&homeScore!==""/);
});

test("team badges use the correct side's feed logo for supported team sports",()=>{
  const context=vm.createContext({isCollegeSport:key=>key==="ncaaf",escapeHtml:String});
  for(const name of ["teamMark","teamBadge"])vm.runInContext(functionSource(name),context);
  const game={away:"Wake Forest Demon Deacons",home:"Miami Hurricanes",awayLogo:"https://a.espncdn.com/i/teamlogos/ncaa/500/154.png"};
  for(const sport of ["ncaaf","nfl","nhl","mlb","nba","wnba","soccer","otherfootball","rugby","rugbyleague","volleyball"]){
    game._sportKey=sport;
    const badge=context.teamBadge(game,"away");
    assert.ok(badge.includes(game.awayLogo));
    assert.ok(badge.includes(">WD</span>"));
    assert.equal(context.teamBadge(game,"home"),"MH");
  }
  game.awayLogo="https://other.example/logo.png";
  assert.equal(context.teamBadge(game,"away"),"WD");
});

test("compact game shows the live score, provider channel and expandable card",()=>{
  const context=vm.createContext({
    gameIdentityKey:g=>g.id,escapeHtml:String,isLiveGame:g=>g.live,isCompletedGame:()=>false,
    getViewingSourceDisplay:()=>({channel:"53",label:"DIRECTV"}),sportLabels:{nfl:"NFL"},isCollegeSport:key=>key==="ncaab",
    sportBadge:()=>"<b>Football</b>",teamBadge:(g,side)=>g[side+"Logo"],
    lovedTeamCardPalette:()=>null,renderCompactDetails:()=>'<div class="compact-game-details">Additional details</div>',formatTime:()=>"1:00 PM ET"
  });
  for(const name of ["liveScore","shortTeamName","compactChannelNumbers","compactMatchupTeam","compactGolfTitle","renderCompactGame"])vm.runInContext(functionSource(name),context);
  const game={id:"test",live:true,_sportKey:"nfl",away:"49ers",home:"Giants",awayScore:7,homeScore:0,awayLogo:"SF",homeLogo:"NY"};
  const html=context.renderCompactGame(game,[],new Set(["test"]));
  assert.match(html,/data-compact-game="test" open/);
  assert.match(html,/LIVE<\/b><span class="compact-live-score"[^>]*>7–0/);
  assert.match(html,/>53<\/span>/);
  assert.equal(context.shortTeamName({_sportKey:"ncaab",away:"West Virginia Mountaineers"},"away"),"WVU");
  assert.equal(context.shortTeamName({_sportKey:"ncaab",homeSchool:"Pittsburgh"},"home"),"Pitt");
  assert.equal(context.shortTeamName({_sportKey:"ncaab",homeSchool:"Michigan State"},"home"),"Michigan State");
  assert.equal(context.shortTeamName({_sportKey:"nhl",home:"Pittsburgh Penguins"},"home"),"Pens");
  assert.equal(context.shortTeamName({_sportKey:"nhl",home:"Detroit Red Wings",homeNickname:"Red Wings"},"home"),"Red Wings");
  context.getViewingSourceDisplay=()=>({channel:"245 / 246",label:"DIRECTV"});
  const compact = context.renderCompactGame(game,[],new Set());
  assert.match(compact,/>245<\/span>/);
  assert.doesNotMatch(compact,/>246<\/span>/);
  const golf=context.renderCompactGame({_sportKey:"golf",away:"PGA TOUR",home:"PGA Tour Q-School presented by Korn Ferry",league:"PGA TOUR"},[],new Set());
  assert.match(golf,/>Q-School<small>PGA TOUR<\/small>/);
  assert.doesNotMatch(golf,/class="compact-team"/);
  assert.match(context.compactMatchupTeam({_sportKey:"ncaab",away:"Northwestern",awaySchool:"Northwestern"},"away"),/data-compact-name="Northwestern"[^>]*>Northwestern<\/span>/);
  assert.match(fs.readFileSync(new URL("../../app.html",import.meta.url),"utf8"),/"Northwestern":"N’western"/);
  assert.match(html,/<div class="compact-game-details">Additional details<\/div>/);
  assert.match(context.renderCompactGame({...game,live:false},[],new Set()),/class="compact-time">1:00 PM<\/span>/);
});

test("Pittsburgh numbers are reserved for verified regional NFL matchups",()=>{
  const context=vm.createContext({easternDateKey:d=>d.toISOString().slice(0,10)});
  vm.runInContext(functionSource("getPittsburghNflLocalChannel"),context);
  const game={_sportKey:"nfl",startTime:"2026-12-06T18:00:00Z",broadcast:"FOX",away:"San Francisco 49ers",home:"New York Giants"};
  assert.equal(context.getPittsburghNflLocalChannel(game).channel,"53");
  const outOfMarket={...game,away:"Green Bay Packers",home:"New Orleans Saints"};
  assert.equal(context.getPittsburghNflLocalChannel(outOfMarket).channel,"Check guide");
  assert.equal(context.getPittsburghNflLocalChannel({...outOfMarket,directvSundayTicketChannel:"9552"}).channel,"9552");
  assert.equal(context.getPittsburghNflLocalChannel({...game,broadcast:"CBS",away:"Cincinnati Bengals",home:"Cleveland Browns"}).channel,"2");
  assert.equal(context.getPittsburghNflLocalChannel({...game,startTime:"2026-12-13T18:00:00Z"}).channel,"Check guide");
  assert.equal(context.getPittsburghNflLocalChannel({...game,broadcast:"NBC"}),null);
});

test("What's On retries only failed feeds and keeps the available games visible",async()=>{
  const calls=[],frames=[];
  const context={
    whatsOnLoadGeneration:1,currentGames:[],selectedDate:new Date("2026-12-07"),
    isLiveGame:()=>false,
    getVisibleSportIds:()=>["nfl","nhl"],SPORT_CATALOG:[{id:"nfl",live:true},{id:"nhl",live:true}],
    toApiDate:()=>"20261207",filterGamesForViewingMode:games=>games,
    document:{hidden:false,createElement:()=>({setAttribute(){}})},navigator:{onLine:true},
    gamesList:{appendChild(){},querySelector:()=>null},hideStatus(){},recordDailySportCount(){},setTimeout:callback=>callback(),
    renderWhatsOn:games=>frames.push(Array.from(games,game=>game.id)),
    fetchSportGamesForWhatsOn:async sportKey=>{
      calls.push(sportKey);
      if(sportKey==="nhl"&&calls.length===2)return {sportKey,error:"timeout"};
      return {sportKey,games:[{_sportKey:sportKey,id:sportKey}]};
    }
  };
  vm.createContext(context);
  vm.runInContext("async "+functionSource("updateWhatsOn"),context);
  await context.updateWhatsOn(1,true);
  assert.deepEqual(calls,["nfl","nhl","nhl"]);
  assert.deepEqual(frames,[["nfl"],["nfl","nhl"]]);
});



test("compact expansion presents unique network info, alternate channels, venue and actions without repeating the matchup",()=>{
  const context=vm.createContext({
    escapeHtml:String,gameIdentityKey:g=>g.id,withoutEspnPlus:s=>s.replace(/espn\\s*\\+/gi,""),
    matchupSearchContext:g=>({context:g.sport||"Soccer",pair:!!(g.away&&g.home)&&g._sportKey!=="golf"}),
    teamRank:(g,side)=>g[side+"Rank"],profileAffinity:()=>({love:false,hate:false}),getActiveProfile:()=>({notifications:{}}),
    renderLoveTeamButtons:(g,labels)=>labels?"<button>Away</button><button>Home</button>":"<button>Team</button>",
    renderTriviaLinks:()=>"<a>TRIVIA</a>",renderHistoryLink:()=>"<a>HISTORY</a>"
  });
  for(const name of ["compactViewingDetails","renderCompactDetails"])vm.runInContext(functionSource(name),context);
  const game={id:"fixture",_sportKey:"soccer",sport:"Soccer",away:"New England Revolution",home:"Vancouver Whitecaps",venue:"BC Place",broadcast:"FOX, Apple TV",startTime:"9:00 PM",homeRank:14};
  const source={channel:"53",note:"FOX • Also: Apple TV",streams:["Apple TV"]};
  const output=context.renderCompactDetails(game,source,"53",["53"]);
  assert.match(output,/FOX · Apple TV/);assert.match(output,/BC Place/);assert.match(output,/Home #14/);
  assert.match(output,/>Away<.*>Home<.*TRIVIA.*HISTORY/);
  assert.doesNotMatch(output,/New England Revolution|Vancouver Whitecaps|9:00 PM|>53<|class="favorite|team-mark|directv-box/);
  assert.equal((output.match(/Apple TV/g)||[]).length,1);
  assert.deepEqual(Array.from(context.compactViewingDetails({...game,broadcast:"FOX · Apple TV+"},source,"53",["53"])),["FOX","Apple TV"]);
  const channels=context.compactViewingDetails({...game,broadcast:"TNT, TBS"},{note:"TNT / TBS • Also: ESPN+",streams:["ESPN+"]},"245 / 247",["245","247"],true);
  assert.deepEqual(Array.from(channels),["TNT","CH 247 · TBS"]);
  const stream=context.compactViewingDetails({...game,broadcast:"PRIME"},{note:"Verified streaming source",streams:["PRIME"]},"PRIME",[]);
  assert.deepEqual(Array.from(stream),[]);
  assert.match(context.renderCompactDetails({...game,_sportKey:"golf",sport:"Golf"},source,"53",["53"]),/TRIVIA.*HISTORY/);
  assert.doesNotMatch(context.renderCompactDetails({...game,_sportKey:"golf",sport:"Golf"},source,"53",["53"]),/>Away<|>Home</);
});
