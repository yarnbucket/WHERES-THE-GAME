import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const html=fs.readFileSync(new URL("../../app.html",import.meta.url),"utf8");
const route=fs.readFileSync(new URL("../src/routes/resolve.js",import.meta.url),"utf8");
function front(){
  const h=vm.createContext({getCurrentServerTime:()=>new Date("2026-12-17T20:03:00Z")});
  vm.runInContext(html.slice(html.indexOf("function statusText("),html.indexOf("function remainingGameCount(")),h);
  vm.runInContext(html.slice(html.indexOf("function isCompletedGame("),html.indexOf("function getDirectvDisplay(")),h);
  return h;
}
test("live detection recognizes soccer halves, overtime, sets and authoritative feed state without treating finals or pregame text as live",()=>{
  const h=front();
  for(const status of ["First Half","Second Half","1st Half","2nd Half","Half Time","In Progress","Extra Time","Penalty Shootout","3rd Quarter","End of 2nd","Bottom 7th","2nd Set","Intermission"]){
    assert.equal(h.isLiveGame({status}),true,status);
  }
  for(const status of ["Scheduled","Quarterfinal","Final/OT","Full Time","End of Game","Postponed","Canceled","Abandoned"]){
    assert.equal(h.isLiveGame({status}),false,status);
  }
  assert.equal(h.isLiveGame({status:"Playing",state:"in"}),true);
  assert.equal(h.isLiveGame({status:{type:{state:"in",description:"Playing"}}}),true);
  assert.equal(h.isLiveGame({status:"First Half",state:"post"}),false);
  assert.equal(h.isLiveGame({status:"First Half",completed:true}),false);
});
test("start-time handoff retains a short unconfirmed game, keeps live matches, removes finals and abandoned games",()=>{
  const h=front();
  const games=[
    {id:"live",status:"First Half",startTime:"2026-12-17T19:00:00Z"},
    {id:"handoff",status:"Scheduled",startTime:"2026-12-17T20:00:00Z"},
    {id:"future",status:"Scheduled",startTime:"2026-12-17T21:00:00Z"},
    {id:"stale",status:"Scheduled",startTime:"2026-12-17T15:00:00Z"},
    {id:"done",status:"Final",startTime:"2026-12-17T19:00:00Z"},
    {id:"cancel",status:"Canceled",startTime:"2026-12-17T21:00:00Z"},
    {id:"postponed",status:"Postponed",startTime:"2026-12-17T21:00:00Z"}
  ];
  assert.deepEqual(Array.from(h.remainingGames(games),game=>game.id),["live","handoff","future"]);
  assert.equal(h.isLiveGame(games[1]),false,"Do not invent a live status during handoff");
});
test("backend passes authoritative state and completion alongside the human-readable status and scores",()=>{
  const h=vm.createContext({getConferenceTag:()=>({id:null,name:null}),getBroadcast:()=>"ESPN"});
  vm.runInContext(route.slice(route.indexOf("function normalizeEvent("),route.indexOf("function normalizeRacingEvent(")),h);
  const event={id:"a",date:"2026-12-17T20:00:00Z",status:{type:{description:"First Half",state:"in",completed:false}},competitions:[{competitors:[{homeAway:"away",score:"0"},{homeAway:"home",score:"1"}]}]};
  const team=h.normalizeEvent(event,"Soccer");
  assert.equal(team.status,"First Half");assert.equal(team.state,"in");assert.equal(team.completed,false);
  assert.equal(team.awayScore,"0");assert.equal(team.homeScore,"1");
  const individual=h.normalizeSingleEvent({...event,status:undefined,competitions:[{status:{type:{description:"Final",state:"post",completed:true}}}]},"Golf","PGA","Event");
  assert.equal(individual.status,"Final");assert.equal(individual.state,"post");assert.equal(individual.completed,true);
});
