import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const html=fs.readFileSync(new URL("../../app.html",import.meta.url),"utf8");
function harness(buttons=[]){
  const i=html.indexOf("const dailySportTotals=new Map()");
  assert.ok(i>=0,"daily total calculation is not implemented");
  const context=vm.createContext({
    observeSmartSeasonCount(){},
    selectedDate:new Date("2026-12-17T17:00:00Z"),
    toApiDate:date=>new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"}).format(date).replaceAll("-",""),
    SPORT_CATALOG:[{id:"nfl",live:true},{id:"nba",live:true},{id:"other",live:false}],
    getVisibleSportIds:()=>["nfl","nba","other"],sportTabs:{querySelectorAll:()=>buttons},
    statusText:game=>String(game.status||"").toLowerCase()
  });
  vm.runInContext(html.slice(i,html.indexOf("function renderSportTabs",i)),context);
  return context;
}
const game=(id,status="Scheduled",startTime="2026-12-17T22:00:00Z")=>({id,status,startTime});
test("daily sport totals include completed, live and scheduled games, deduplicate and exclude other Eastern dates and canceled games",()=>{
  const h=harness();
  h.recordDailySportCount("20261217",{sportKey:"nfl",games:[game("a","Final"),game("b","In Progress"),game("c"),game("a","Final"),game("d","Scheduled","2026-12-18T06:00:00Z"),game("e","Canceled"),game("f","Postponed")]});
  assert.equal(h.dailySportCountLabel("nfl"),"3");
  assert.equal(h.dailySportCountLabel("nba"),"–");
  assert.equal(h.dailySportCountLabel("whats-on"),"3+");
});
test("zero requires a successful empty response; failures retain known counts and unsupported feeds stay unknown",()=>{
  const h=harness();
  h.recordDailySportCount("20261217",{sportKey:"nfl",games:[]});
  assert.equal(h.dailySportCountLabel("nfl"),"0");
  assert.equal(h.dailySportCountLabel("whats-on"),"0+");
  h.recordDailySportCount("20261217",{sportKey:"nba",games:[game("g")]});
  assert.equal(h.dailySportCountLabel("whats-on"),"1");
  h.recordDailySportCount("20261217",{sportKey:"nba",error:"timeout",games:[]});
  assert.equal(h.dailySportCountLabel("nba"),"1");
  assert.equal(h.dailyCountFreshness("nba"),"last-known");
  assert.equal(h.dailySportCountLabel("other"),"–");
  assert.equal(h.dailySportCountLabel("whats-on"),"1");
  h.recordDailySportCount("20261217",{sportKey:"nba",games:[]});
  assert.equal(h.dailySportCountLabel("whats-on"),"0");
  assert.equal(h.dailyCountFreshness("nba"),"live");
});
test("changing the selected date resets totals and late responses cannot populate the new day",()=>{
  const h=harness();
  h.recordDailySportCount("20261217",{sportKey:"nba",games:[game("a")]});
  h.selectedDate=new Date("2026-12-18T17:00:00Z");
  assert.equal(h.dailySportCountLabel("nba"),"–");
  h.recordDailySportCount("20261217",{sportKey:"nba",games:[game("a")]});
  assert.equal(h.dailySportCountLabel("nba"),"–");
  h.recordDailySportCount("20261218",{sportKey:"nba",games:[game("b","Scheduled","2026-12-18T22:00:00Z")]});
  assert.equal(h.dailySportCountLabel("nba"),"1");
});

test("inline badge uses exact unparenthesized counts, muted confirmed zero and distinguishable unknown feeds",()=>{
  const makeButton=sport=>{
    const count={textContent:"",dataset:{}};
    return {dataset:{sport},count,querySelector:()=>count,title:""};
  };
  const nfl=makeButton("nfl"),nba=makeButton("nba"),all=makeButton("whats-on");
  const h=harness([nfl,nba,all]);
  const date="20261217";
  h.updateSportTabCounts();
  assert.equal(nfl.count.textContent,"–");
  assert.equal(nfl.count.dataset.countState,"unknown");
  assert.match(h.sportTabCountMarkup(),/data-count-state="unknown">–</);
  h.recordDailySportCount(date,{sportKey:"nfl",games:Array.from({length:250},(_,i)=>game("nfl-"+i))});
  assert.equal(nfl.count.textContent,"250");
  assert.equal(nfl.count.dataset.countState,"available");
  assert.equal(all.count.textContent,"250+");
  assert.match(all.title,/at least 250/);
  h.recordDailySportCount(date,{sportKey:"nba",games:[]});
  assert.equal(nba.count.textContent,"0");
  assert.equal(nba.count.dataset.countState,"empty");
  assert.equal(all.count.textContent,"250");
  h.recordDailySportCount(date,{sportKey:"nfl",games:Array.from({length:1000},(_,i)=>game("nfl-"+i))});
  assert.equal(nfl.count.textContent,"1000");
  assert.equal(all.count.textContent,"1000");
  h.recordDailySportCount(date,{sportKey:"nfl",error:"timeout"});
  assert.equal(nfl.count.textContent,"1000");
  assert.equal(nfl.count.dataset.countState,"available");
  assert.equal(nfl.count.dataset.countFreshness,"last-known");
  assert.match(nfl.title,/last-known/);
  assert.equal(all.count.textContent,"1000");
});


test("saved daily totals are available immediately, missing feeds remain unknown and older snapshots cannot overwrite live counts",()=>{
  const h=harness();
  const snapshot={updatedAt:"2026-12-17T13:00:00Z",days:{
    "20261217":{nfl:[game("a"),game("b","Final"),game("a"),game("cancel","Canceled")],nba:[],other:[game("ignored")]},
    "20261218":{nfl:[game("future","Scheduled","2026-12-18T22:00:00Z")]},
    "20261219":{nba:[game("third","Scheduled","2026-12-19T22:00:00Z")]}
  }};
  h.seedDailySnapshotCounts(snapshot);
  assert.equal(h.dailySportCountLabel("nfl"),"2");
  assert.equal(h.dailySportCountLabel("nba"),"0");
  assert.equal(h.dailySportCountLabel("other"),"–");
  assert.equal(h.dailySportCountLabel("whats-on"),"2");
  assert.equal(h.dailyCountFreshness("nfl"),"saved");
  assert.equal(h.getDailySearchFeed("20261217","nfl"),undefined,"A snapshot must not masquerade as fresh live search data");
  h.recordDailySportCount("20261217",{sportKey:"nfl",error:"HTTP 503"});
  assert.equal(h.dailySportCountLabel("nfl"),"2");
  assert.equal(h.dailyCountFreshness("nfl"),"last-known");
  h.recordDailySportCount("20261217",{sportKey:"nfl",games:[]});
  h.seedDailySnapshotCounts(snapshot);
  assert.equal(h.dailySportCountLabel("nfl"),"0","Older snapshot cannot revive a game after a successful live empty response");
  assert.equal(h.dailyCountFreshness("nfl"),"live");
  h.selectedDate=new Date("2026-12-18T17:00:00Z");
  assert.equal(h.dailySportCountLabel("whats-on"),"1+");
  assert.equal(h.dailySportCountLabel("nba"),"–");
  h.recordDailySportCount("20261217",{sportKey:"nfl",games:[game("late")]});
  assert.equal(h.dailySportCountLabel("nfl"),"1");
  h.recordDailySportCount("20261218",{sportKey:"nfl",games:[game("future2","Scheduled","2026-12-18T23:00:00Z"),game("future3","Scheduled","2026-12-18T23:00:00Z")]});
  h.selectedDate=new Date("2026-12-24T17:00:00Z");
  assert.equal(h.dailySportCountLabel("whats-on"),"–");
  h.selectedDate=new Date("2026-12-17T17:00:00Z");
  assert.equal(h.dailySportCountLabel("nfl"),"0");
  h.selectedDate=new Date("2026-12-18T17:00:00Z");
  assert.equal(h.dailySportCountLabel("nfl"),"2");
});

test("date-specific count history is bounded and does not clear the active date when seeding other days",()=>{
  const h=harness();
  h.recordDailySportCount("20261217",{sportKey:"nfl",games:[game("today")]});
  const days={};
  for(let day=18;day<=31;day++)days["202612"+day]={nba:[game("future-"+day,"Scheduled","2026-12-"+day+"T22:00:00Z")]};
  h.seedDailySnapshotCounts({updatedAt:"2026-12-17T13:00:00Z",days});
  assert.equal(vm.runInContext("dailyCountDates.size",h),10);
  assert.equal(h.dailySportCountLabel("nfl"),"1");
  h.selectedDate=new Date("2026-12-31T17:00:00Z");
  assert.equal(h.dailySportCountLabel("nba"),"1");
});
