import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const html=fs.readFileSync(new URL("../../app.html",import.meta.url),"utf8");
function harness(){
  const i=html.indexOf("const dailySportTotals=new Map()");
  assert.ok(i>=0,"daily total calculation is not implemented");
  const context=vm.createContext({
    observeSmartSeasonCount(){},
    selectedDate:new Date("2026-12-17T17:00:00Z"),
    toApiDate:date=>new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"}).format(date).replaceAll("-",""),
    SPORT_CATALOG:[{id:"nfl",live:true},{id:"nba",live:true},{id:"other",live:false}],
    getVisibleSportIds:()=>["nfl","nba","other"],sportTabs:{querySelectorAll:()=>[]},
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
test("zero requires a successful empty response; failed or unsupported feeds remain unknown",()=>{
  const h=harness();
  h.recordDailySportCount("20261217",{sportKey:"nfl",games:[]});
  assert.equal(h.dailySportCountLabel("nfl"),"0");
  assert.equal(h.dailySportCountLabel("whats-on"),"0+");
  h.recordDailySportCount("20261217",{sportKey:"nba",games:[game("g")]});
  assert.equal(h.dailySportCountLabel("whats-on"),"1");
  h.recordDailySportCount("20261217",{sportKey:"nba",error:"timeout",games:[]});
  assert.equal(h.dailySportCountLabel("nba"),"–");
  assert.equal(h.dailySportCountLabel("other"),"–");
  assert.equal(h.dailySportCountLabel("whats-on"),"0+");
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
