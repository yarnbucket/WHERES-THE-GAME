import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const html=fs.readFileSync(new URL("../../app.html",import.meta.url),"utf8");
const day="20261217";
const game=(id,status="Scheduled",startTime="2026-12-17T22:00:00Z",sport="nba")=>({id,status,startTime,_sportKey:sport,name:id});
function harness(){
  const marker=html.indexOf("// Smart Search: exact sport and league aliases");
  assert.ok(marker>=0,"Smart Search is not implemented");
  const h=vm.createContext({
    selectedDate:new Date("2026-12-17T17:00:00Z"),
    toApiDate:date=>new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"}).format(date).replaceAll("-",""),
    getVisibleSportIds:()=>["nba"],sportTabs:{querySelectorAll:()=>[]},
    statusText:g=>String(g.status||""),observeSmartSeasonCount(){},
    gameIdentityKey:g=>[g._sportKey,g.id,g.startTime].join("|"),
    globalSearchSnapshot:null,currentGames:[],globalSearchGeneration:1,
    fetchSportGamesForWhatsOn:async sportKey=>({sportKey,games:[]})
  });
  vm.runInContext(html.slice(html.indexOf("const SPORT_CATALOG="),html.indexOf("const sportLabels=")),h);
  vm.runInContext(html.slice(html.indexOf("function normalizeGameSearchText("),html.indexOf("function gameSearchText(")),h);
  vm.runInContext(html.slice(html.indexOf("const dailySportTotals=new Map()"),html.indexOf("function renderSportTabs")),h);
  vm.runInContext(html.slice(marker,html.indexOf("function renderGlobalSearch(",marker)),h);
  return h;
}
const sports=(h,q)=>Array.from(h.classifyGlobalSearch(q)?.sports||[]).sort();
test("exact case-insensitive sport groups and league aliases select the correct daily feeds",()=>{
  const h=harness();
  assert.deepEqual(sports(h,"Basketball"),["nba","ncaab","ncaaw","otherbasketball","wnba"]);
  assert.deepEqual(sports(h,"NCAA Basketball"),["ncaab","ncaaw"]);
  assert.deepEqual(sports(h,"college basketball"),["ncaab","ncaaw"]);
  assert.deepEqual(sports(h,"NCAAB"),["ncaab"]);
  assert.deepEqual(sports(h,"Men’s College Basketball"),["ncaab"]);
  assert.deepEqual(sports(h,"NCAAW"),["ncaaw"]);
  assert.deepEqual(sports(h,"women's college basketball"),["ncaaw"]);
  assert.deepEqual(sports(h,"N.B.A."),["nba"]);
  assert.deepEqual(sports(h,"football"),["ncaaf","nfl","otherfootball"]);
  assert.deepEqual(sports(h,"soccer"),["collegesoccer","soccer"]);
  assert.deepEqual(sports(h,"MLB"),["mlb"]);
  assert.deepEqual(sports(h,"hockey"),["collegehockey","nhl","otherhockey"]);
  assert.deepEqual(sports(h,"boxing"),["boxing"]);
  for(const q of ["Pittsburgh","Penguins","Duke","NBA Lakers","Pitt basketball","Rangers","basket"])assert.equal(h.classifyGlobalSearch(q),null);
});
test("daily search keeps finals and live games, sorts by time, rejects other dates and canceled events, and deduplicates",()=>{
  const h=harness();
  h.recordDailySportCount(day,{sportKey:"nba",games:[
    game("late"),game("final","Final","2026-12-17T16:00:00Z"),
    game("live","In Progress","2026-12-17T20:00:00Z"),game("late"),
    game("other","Scheduled","2026-12-18T06:00:00Z"),game("cancel","Canceled")
  ]});
  h.globalSearchSnapshot={days:{[day]:{nba:[game("obsolete")],ncaab:[game("college","Scheduled","2026-12-17T21:00:00Z","ncaab")]}}};
  assert.deepEqual(Array.from(h.collectDailySearchGames(day,["nba","ncaab"]),g=>g.id),["final","live","college","late"]);
});
test("confirmed empty live data supersedes old snapshot and failed feeds preserve available fallback",()=>{
  const h=harness();
  h.globalSearchSnapshot={days:{[day]:{nba:[game("cached")],wnba:[game("saved","Scheduled","2026-12-17T22:00:00Z","wnba")]}}};
  h.recordDailySportCount(day,{sportKey:"nba",games:[]});
  h.recordDailySportCount(day,{sportKey:"wnba",error:"timeout"});
  assert.deepEqual(Array.from(h.collectDailySearchGames(day,["nba","wnba"]),g=>g.id),["saved"]);
  assert.deepEqual(Array.from(h.dailySearchMissingSports(day,["nba","wnba"])),["wnba"]);
  h.recordDailySportCount(day,{sportKey:"nba",error:"timeout"});
  assert.deepEqual(Array.from(h.dailySearchMissingSports(day,["nba"])),["nba"]);
});
test("daily query reuses fresh raw feeds, requests only missing leagues, and discards late results after a new query",async()=>{
  const h=harness(),requests=[];
  h.recordDailySportCount(day,{sportKey:"nba",games:[game("existing")]});
  h.fetchSportGamesForWhatsOn=async(sportKey,date)=>{requests.push([sportKey,date]);return {sportKey,games:[game(sportKey,"Scheduled","2026-12-17T22:00:00Z",sportKey)]}};
  await h.loadDailySearchFeeds(day,["nba","ncaab","ncaaw","wnba"],1);
  assert.deepEqual(requests.map(r=>r[0]).sort(),["ncaab","ncaaw","wnba"]);
  assert.deepEqual(Array.from(h.dailySearchMissingSports(day,["nba","ncaab","ncaaw","wnba"])),[]);
  h.fetchSportGamesForWhatsOn=async sportKey=>{h.globalSearchGeneration=2;return {sportKey,games:[game("late")]};};
  await h.loadDailySearchFeeds(day,["mlb"],1);
  assert.equal(h.getDailySearchFeed(day,"mlb"),undefined);
});
test("daily cache separates selected dates and bounds retained date history",()=>{
  const h=harness();
  h.rememberDailySearchFeed("20261217","nba",[game("today")]);
  h.rememberDailySearchFeed("20261218","nba",[game("tomorrow","Scheduled","2026-12-18T22:00:00Z")]);
  assert.deepEqual(Array.from(h.collectDailySearchGames("20261218",["nba"]),g=>g.id),["tomorrow"]);
  h.rememberDailySearchFeed("20261219","nba",[]);
  h.rememberDailySearchFeed("20261220","nba",[]);
  assert.equal(h.getDailySearchFeed("20261217","nba"),undefined);
});

test("team search rendering keeps its upcoming path, excludes completed and out-of-window results, and reports matches",()=>{
  const h=harness();
  Object.assign(h,{
    gameSearchInput:{value:"Penguins"},globalSearchTitle:{textContent:"NBA"},globalSearchStatus:{},globalSearchMatches:{},
    getCurrentServerTime:()=>new Date("2026-12-17T14:00:00Z"),globalSearchPending:false,
    globalSearchRenderedMarkup:null,searchResultGames:new Map(),searchResultConflicts:new Set(),
    profileAllowsGame:()=>true,directvNationalConflictKeys:()=>new Set(),gameMatchesSearch:()=>false,
    isCompletedGame:g=>g.status==="Final",isLiveGame:g=>g.status==="In Progress",
    formatDate:date=>date.toISOString(),formatTime:x=>x,shortTeamName:(g,side)=>g[side],
    sportLabels:{nhl:"NHL"},getViewingSourceDisplay:()=>({channel:"659"}),escapeHtml:String,
    globalSearchTeams:{days:14,partial:false,games:[
      game("match","Scheduled","2026-12-20T22:00:00Z","nhl"),
      game("outside","Scheduled","2026-12-31T22:00:00Z","nhl"),
      game("boundary","Scheduled","2026-12-31T12:00:00Z","nhl"),
      game("final","Final","2026-12-20T22:00:00Z","nhl"),
      game("cancel","Canceled","2026-12-20T22:00:00Z","nhl")
    ]}
  });
  const start=html.indexOf("function renderGlobalSearch(){");
  vm.runInContext(html.slice(start,html.indexOf("async function updateGlobalSearch(){",start)),h);
  h.renderGlobalSearch();
  assert.equal(h.globalSearchTitle.textContent,"Upcoming games");
  assert.equal(h.globalSearchStatus.textContent,"2 matches · Team schedules up to 14 days");
  assert.deepEqual(Array.from(h.searchResultGames.values(),g=>g.id),["match","boundary"]);
  assert.match(h.globalSearchMatches.innerHTML,/659/);
});
