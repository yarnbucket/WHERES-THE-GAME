import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const html=fs.readFileSync(new URL("../../app.html",import.meta.url),"utf8");
const source=html.slice(html.indexOf("async function updateWhatsOn("),html.indexOf("function teamMark("));
const sharedSource=html.slice(html.indexOf("const SHARED_SCHEDULE_FRESH_MS"),html.indexOf("function fetchSportGamesForWhatsOn("));
const game=(id,sport)=>({id,name:id,_sportKey:sport,startTime:"2026-12-18T00:00:00Z"});

async function runStartup({snapshot=true,failedSport=null,background=false,waitForFeed=null,backgroundGames=null,feedGames=null,onRender=null,cachedFeeds=null}={}){
  const sports=["nfl","nba","nhl","soccer","golf","tennis","volleyball","rugby"];
  const rendered=[],renderedCounts=[],progress=[],attempts={},requests=[];
  let visible=false,wakeCalls=0;
  const gamesList={
    set innerHTML(value){visible=false},
    querySelector(selector){return selector===".games"&&visible?{}:null},
    appendChild(){},
  };
  const context=vm.createContext({
    observeSmartSeasonCount(){},
    currentGames:background?(backgroundGames||[game("saved","nba")]):[],favoritesOnly:false,lastWhatsOnClock:0,
    selectedDate:new Date("2026-12-17"),whatsOnLoadGeneration:1,SPORT_CATALOG:sports.map(id=>({id,live:true})),
    isLiveGame:g=>["In Progress","First Half","Second Half"].includes(g.status),sportTabs:{querySelectorAll:()=>[]},statusText:game=>String(game.status||""),getVisibleSportIds:()=>sports,dateLabel:{},scheduleTitle:{},gamesList,formatDate:()=>"",toApiDate:()=>"20261217",
    showScheduleProgress:(label,percent)=>progress.push(percent),hideStatus(){},updateDateMeta(){},syncServerTime(){},
    wakeBackend:async()=>{wakeCalls++;return {}},fetchScheduleSnapshot:async()=>snapshot?{updatedAt:"2026-12-17T12:00:00Z",feeds:{nba:[game("saved","nba")]}}:null,
    filterGamesForViewingMode:games=>games,
    fetchSportGamesForWhatsOn:async (sportKey,date,reuseFresh=false)=>{
      const cached=context.getSharedScheduleFeed(date,sportKey);
      if(reuseFresh&&cached?.fresh)return {sportKey,games:cached.games,fetchedAt:cached.fetchedAt};
      requests.push(sportKey);attempts[sportKey]=(attempts[sportKey]||0)+1;
      if(waitForFeed)await waitForFeed(sportKey);
      if(sportKey===failedSport&&attempts[sportKey]===1)return {sportKey,error:"timeout",games:[]};
      return {sportKey,games:feedGames?feedGames(sportKey):sportKey==="nba"?[game("live","nba")]:sportKey==="soccer"?[game("late","soccer")]:[]};
    },
    renderWhatsOn:games=>{visible=games.length>0;rendered.push(games.map(g=>g.id).sort().join(","));renderedCounts.push(context.dailySportCountLabel("nba"));onRender?.(games)},
    document:{hidden:false,createElement:()=>({setAttribute(){}})},navigator:{onLine:true},console,
    setTimeout:fn=>{fn();return 0},
  });
  vm.runInContext(html.slice(html.indexOf("const dailySportTotals=new Map()"),html.indexOf("function renderSportTabs")),context);
  vm.runInContext(sharedSource,context);
  if(cachedFeeds)for(const sport of sports)context.rememberDailySearchFeed("20261217",sport,cachedFeeds[sport]||[]);
  vm.runInContext(source,context);
  await context.updateWhatsOn(1,background);
  return {rendered,renderedCounts,progress,attempts,requests,wakeCalls,nbaTotal:context.dailySportCountLabel("nba"),soccerTotal:context.dailySportCountLabel("soccer"),allTotal:context.dailySportCountLabel("whats-on"),currentGames:context.currentGames.map(g=>g.id).sort()};
}

test("saved schedule stays visible until the combined live schedule is ready",async()=>{
  const result=await runStartup();
  assert.deepEqual(result.rendered,["saved","late,live"]);
  assert.equal(result.renderedCounts[0],"1","Saved cards and counts must become available together");
  assert.equal(result.requests.length,8);
  assert.equal(result.progress.at(-1),100);
  assert.equal(result.allTotal,"2");
  assert.equal(result.nbaTotal,"1");
});

test("fresh shared schedules replace the older snapshot without new feed requests or a backend wake",async()=>{
  const result=await runStartup({cachedFeeds:{nba:[game("cached","nba")]}});
  assert.deepEqual(result.rendered,["cached","cached"]);
  assert.equal(result.wakeCalls,0);
  assert.equal(result.requests.length,0);
  assert.equal(result.nbaTotal,"1");
});

test("cold startup publishes core games first then the combined schedule",async()=>{
  const result=await runStartup({snapshot:false});
  assert.deepEqual(result.rendered,["live","late,live"]);
  assert.deepEqual(result.requests.slice(0,3),["nfl","nba","nhl"]);
});

test("a failed feed is retried without discarding successful feeds",async()=>{
  const result=await runStartup({failedSport:"soccer"});
  assert.equal(result.attempts.soccer,2);
  assert.equal(result.soccerTotal,"1");
  assert.deepEqual(result.rendered,["saved","live","late,live"]);
});

test("background refresh publishes once without startup progress",async()=>{
  const result=await runStartup({background:true});
  assert.deepEqual(result.rendered,["late,live"]);
  assert.deepEqual(result.progress,[]);
});

test("unchanged rendered schedule does not replace existing nodes",()=>{
  const src=html.slice(html.indexOf("function renderWhatsOn("),html.indexOf("const BACKEND_WAKE_TIMEOUT_MS"));
  let writes=0;
  const gamesList={
    firstElementChild:null,
    set innerHTML(value){writes++;this.firstElementChild={}},
    querySelectorAll:()=>[],querySelector:()=>null
  };
  const context=vm.createContext({
    gamesList,remainingGames:games=>games,sortWhatsOnGames:games=>games,whatsOnSort:"time",
    whatsOnListingType:()=>"card",isFavorite:()=>false,profileAffinity:()=>({love:false}),
    selectedViewingMode:"standard",showEspnPlus:true,whatsOnView:"compact",scheduleTitle:{},
    renderCompactGame:game=>game.name,renderGame:game=>game.name,
    directvNationalConflictKeys:()=>new Set(),compactTeamNameObserver:{disconnect(){},observe(){}},
    updateDateMeta(){},lastWhatsOnMarkup:null,lastWhatsOnSection:null,
  });
  vm.runInContext(src,context);
  context.renderWhatsOn([game("a","nba")]);
  const original=gamesList.firstElementChild;
  context.renderWhatsOn([game("a","nba")]);
  assert.equal(writes,1);
  assert.equal(gamesList.firstElementChild,original);
  context.renderWhatsOn([game("b","nba")]);
  assert.equal(writes,2);
  gamesList.firstElementChild={}; // another view replaced the schedule
  context.renderWhatsOn([game("b","nba")]);
  assert.equal(writes,3);
});


test("a slow core feed does not block other feeds and no more than six are active",async()=>{
  const started=[];
  let active=0,peak=0,releaseSlow;
  const slow=new Promise(resolve=>{releaseSlow=resolve});
  const loading=runStartup({waitForFeed:async sport=>{
    started.push(sport);active++;peak=Math.max(peak,active);
    if(sport==="nfl")await slow;
    else await new Promise(resolve=>setImmediate(resolve));
    active--;
  }});
  await new Promise(resolve=>setTimeout(resolve,60));
  const advanced=started.includes("rugby");
  releaseSlow();
  const result=await loading;
  assert.equal(advanced,true,"an available worker should start later feeds before slow NFL completes");
  assert.deepEqual(started.slice(0,3),["nfl","nba","nhl"]);
  assert.ok(peak<=6,"sports service concurrency must remain bounded");
  assert.deepEqual(result.rendered,["saved","late,live"]);
});

test("background scan prioritizes live sports and publishes changed scores before a slow unrelated feed finishes",async()=>{
  let releaseSlow,scorePublished;
  const slow=new Promise(resolve=>{releaseSlow=resolve});
  const early=new Promise(resolve=>{scorePublished=resolve});
  const prior={...game("match","soccer"),status:"First Half",awayScore:0,homeScore:0};
  const loading=runStartup({background:true,backgroundGames:[prior],
    feedGames:sport=>sport==="soccer"?[{...prior,status:"Second Half",awayScore:2,homeScore:1}]:[],
    waitForFeed:sport=>sport==="nfl"?slow:Promise.resolve(),
    onRender:games=>{if(games.some(g=>g.id==="match"&&g.awayScore===2))scorePublished(true)}
  });
  let timer;
  try{
    assert.equal(await Promise.race([early,new Promise(resolve=>{timer=setTimeout(()=>resolve(false),300)})]),true,
      "A changed live score must publish while the unrelated NFL request is still pending");
  }finally{clearTimeout(timer);releaseSlow()}
  const result=await loading;
  assert.equal(result.requests[0],"soccer");
  assert.equal(result.requests.length,8,"No additional requests for early score publishing");
});
