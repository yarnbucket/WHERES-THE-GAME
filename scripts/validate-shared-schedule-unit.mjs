import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";

const app=readFileSync(new URL("../app.html",import.meta.url),"utf8");
const extract=(from,to)=>app.slice(app.indexOf(from),app.indexOf(to,app.indexOf(from)));
const cache=extract("const dailySearchFeeds=new Map();","// Keep counts small");
const shared=extract("const pendingWhatsOnSports=new Map();","async function fetchSportGamesForWhatsOnUnshared");
const load=extract("async function loadGames(){","function loadFavorites()");
let requests=0,fail=false,empty=false,delay=0,live=false,now=1000000;
const dates={a:"20261218",b:"20261219"};
const game=(date,name)=>({id:date+name,name,status:"Scheduled",_sportKey:"nhl"});
const saved={a:[game(dates.a,"Saved NHL")],b:[game(dates.b,"Tomorrow NHL")]};
const ctx=vm.createContext({console,Date:class extends Date{static now(){return now}},navigator:{onLine:true},setTimeout,clearTimeout});
vm.runInContext(`
let selectedSport="nhl",selectedDate="${dates.a}",scheduleView="today",favoritesOnly=false,currentGames=[],lastUnfilteredProfileGames=[],currentNcaafRankingMeta=null,currentNcaafRankLookup=null,whatsOnLoadGeneration=0,developerMode=false,selectedViewingMode="standard";
const SPORT_CATALOG=[{id:"nhl",live:true},{id:"nba",live:true}],sportLabels={nhl:"NHL",nba:"NBA"},VIEWING_MODES={};
const gamesList={innerHTML:""},dateLabel={textContent:""},scheduleTitle={textContent:""};let status="";
const toApiDate=x=>x,formatDate=x=>x,updateSmartSeasonTabs=()=>{},updateSportTabCounts=()=>{},updateDateMeta=()=>{},renderCollegeFilter=()=>{},renderProFilter=()=>{},isCollegeSport=()=>false,isProSport=()=>true,
filterGamesForViewingMode=x=>x,activeOrFutureGames=x=>x.filter(g=>g.status!=="Final"),
setStatus=x=>status=x,hideStatus=()=>status="",renderProGames=()=>{gamesList.innerHTML=currentGames.map(g=>g.name).join(",");hideStatus()},renderGames=renderProGames,renderCollegeGames=renderProGames,syncServerTime=()=>{},recordDailySportCount=()=>{};
`,ctx);
ctx.fetchSportGamesForWhatsOnUnshared=async(sportKey,date)=>{
  requests++;
  if(delay)await new Promise(r=>setTimeout(r,delay));
  if(fail)return {sportKey,error:"timeout"};
  const games=empty||sportKey!=="nhl"?[]:[{...game(date,"Live NHL"),...(live?{status:"In Progress",awayScore:2,homeScore:1}:{})}];
  return {sportKey,games,serverTime:null};
};
ctx.fetchScheduleSnapshot=async date=>({feeds:{nhl:date===dates.a?saved.a:saved.b,nba:[]},updatedAt:new Date(now-2000).toISOString()});
vm.runInContext(cache+shared+load,ctx);
const run=source=>vm.runInContext(source,ctx);
const select=(sport,date)=>run(`selectedSport=${JSON.stringify(sport)};selectedDate=${JSON.stringify(date)};loadGames()`);
const rows=()=>JSON.parse(run("JSON.stringify(currentGames)"));
// Two consumers use one pending request, then a tab reuses the same fresh raw feed.
delay=20;
await run(`Promise.all([fetchSportGamesForWhatsOn("nhl","${dates.a}"),fetchSportGamesForWhatsOn("nhl","${dates.a}")])`);
assert.equal(requests,1);
await select("nhl",dates.a);
assert.equal(requests,1);assert.equal(rows()[0].name,"Live NHL");
// Stale cache plus outage keeps known schedule, with stale marker; no wrong date.
now+=61000;fail=true;
await select("nhl",dates.a);
assert.equal(rows()[0].name,"Saved NHL");assert.ok(rows()[0]._snapshotUpdatedAt);
await select("nhl",dates.b);
assert.equal(rows()[0].name,"Tomorrow NHL");assert.ok(rows()[0]._snapshotUpdatedAt);
// Empty successful feed is authoritative, even if snapshot has events.
fail=false;empty=true;
await select("nhl",dates.b);
assert.deepEqual(rows(),[]);
await select("nhl",dates.b);
assert.deepEqual(rows(),[]);
// In-flight old request cannot overwrite a different selected tab.
empty=false;delay=40;
run("dailySearchFeeds.clear()");
const pending=select("nhl",dates.a);
await select("nba",dates.a);await pending;
assert.equal(run("selectedSport"),"nba");assert.deepEqual(rows(),[]);
// Completed feeds remain cached even when the user switches tabs.
const before=requests;await select("nhl",dates.a);assert.equal(requests,before);
assert.equal(rows()[0].name,"Live NHL");
// A real refresh replaces stale score data, preserving the existing live state.
now+=61000;live=true;delay=0;await select("nhl",dates.a);
assert.equal(rows()[0].awayScore,2);assert.equal(rows()[0].status,"In Progress");
// No more than three distinct date buckets are retained.
run('rememberDailySearchFeed("20261220","nhl",[]);rememberDailySearchFeed("20261221","nhl",[])');
assert.ok(run("dailySearchFeeds.size")<=3);
console.log("PASS: 7 shared schedule checks (reuse, coalescing, failures, future dates, empty response, navigation races, live scores)");
