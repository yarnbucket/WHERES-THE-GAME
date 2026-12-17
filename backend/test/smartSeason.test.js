import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const html=fs.readFileSync(new URL("../../app.html",import.meta.url),"utf8");
function harness(saved=new Map()){
  const start=html.indexOf("const SMART_SEASON_WINDOWS=");
  assert.ok(start>=0,"Smart Season Mode is not implemented");
  const today=new Date("2026-12-17T17:00:00Z");
  const buttons=["whats-on","mlb","nfl","wnba","soccer"].map(sport=>({dataset:{sport},hidden:false}));
  const setting={checked:false,addEventListener(_,fn){this.change=fn}};
  const h=vm.createContext({
    localStorage:{getItem:key=>saved.get(key)||null,setItem:(key,value)=>saved.set(key,value)},
    document:{getElementById:()=>setting},sportTabs:{querySelectorAll:()=>buttons},
    selectedDate:today,selectedSport:"whats-on",
    getCurrentServerTime:()=>today,toApiDate:date=>date.toISOString().slice(0,10).replaceAll("-",""),
    statusText:game=>String(game.status||""),buttons,setting,today
  });
  vm.runInContext(html.slice(start,html.indexOf("// Live daily totals",start)),h);
  return h;
}
test("season mode is opt-in and preserves active sports on quiet game days",()=>{
  const h=harness();
  h.observeSmartSeasonCount("20261217","mlb",0);
  h.observeSmartSeasonCount("20261217","nfl",0);
  h.observeSmartSeasonCount("20261217","soccer",0);
  assert.equal(h.buttons.some(b=>b.hidden),false);
  h.setting.checked=true;h.setting.change();
  assert.deepEqual(h.buttons.filter(b=>b.hidden).map(b=>b.dataset.sport),["mlb"]);
  h.setting.checked=false;h.setting.change();
  assert.equal(h.buttons.some(b=>b.hidden),false);
});
test("off-season remains hidden across year boundary until positive game evidence; season stays visible on idle days",()=>{
  const h=harness();
  h.observeSmartSeasonCount("20261217","mlb",0,"20261217");
  assert.equal(h.smartSeasonIsHidden("mlb"),true);
  h.observeSmartSeasonCount("20270215","mlb",0,"20270215");
  assert.equal(h.smartSeasonIsHidden("mlb"),true);
  h.observeSmartSeasonCount("20270216","mlb",1,"20270216");
  h.observeSmartSeasonCount("20270217","mlb",0,"20270217");
  assert.equal(h.smartSeasonIsHidden("mlb"),false);
  h.observeSmartSeasonCount("20271217","mlb",0,"20271217");
  assert.equal(h.smartSeasonIsHidden("mlb"),true);
});
test("positive evidence in a quiet window latches until the next season boundary",()=>{
  const h=harness();
  h.observeSmartSeasonCount("20261217","mlb",0);
  h.observeSmartSeasonCount("20261217","mlb",1);
  h.observeSmartSeasonCount("20270110","mlb",0,"20270110");
  assert.equal(h.smartSeasonIsHidden("mlb"),false);
  h.observeSmartSeasonCount("20271217","mlb",0,"20271217");
  assert.equal(h.smartSeasonIsHidden("mlb"),true);
});
test("historical dates, failed feeds and empty snapshots cannot hide or revive tabs",()=>{
  const h=harness();
  h.observeSmartSeasonCount("20261216","mlb",1);
  h.observeSmartSeasonCount("20261217","mlb",null);
  assert.equal(h.smartSeasonIsHidden("mlb"),false);
  h.observeSmartSeasonCount("20261217","mlb",0);
  h.observeSmartSeasonCount("20261217","mlb",null);
  h.observeSmartSeasonSnapshot({days:{"20261218":{mlb:[]}}});
  assert.equal(h.smartSeasonIsHidden("mlb"),true);
  h.observeSmartSeasonSnapshot({days:{"20261216":{mlb:[{status:"Scheduled"}]},"20261218":{mlb:[{status:"Canceled"}]}}});
  assert.equal(h.smartSeasonIsHidden("mlb"),true);
  h.observeSmartSeasonSnapshot({days:{"20261218":{mlb:[{status:"Scheduled",startTime:"2026-12-18T22:00:00Z"}]}}});
  assert.equal(h.smartSeasonIsHidden("mlb"),false);
});
test("preference and state survive reload and navigation does not hide selected tabs",()=>{
  const saved=new Map();
  const h=harness(saved);
  h.observeSmartSeasonCount("20261217","mlb",0);
  h.setting.checked=true;h.setting.change();
  const restored=harness(saved);
  restored.updateSmartSeasonTabs();
  assert.equal(restored.buttons[1].hidden,true);
  restored.selectedSport="mlb";restored.updateSmartSeasonTabs();
  assert.equal(restored.buttons[1].hidden,false);
  restored.selectedSport="whats-on";restored.selectedDate=new Date("2026-12-18T17:00Z");restored.updateSmartSeasonTabs();
  assert.equal(restored.buttons[1].hidden,false);
});
