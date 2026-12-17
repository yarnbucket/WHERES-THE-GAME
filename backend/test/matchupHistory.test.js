import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const html=fs.readFileSync(new URL("../../app.html",import.meta.url),"utf8");
const h=vm.createContext({URL,encodeURIComponent});
vm.runInContext(html.slice(html.indexOf("const SPORT_CATALOG="),html.indexOf("const SPORT_PREFS_KEY=")),h);
vm.runInContext(html.slice(html.indexOf("function escapeHtml("),html.indexOf("function readProfiles(")),h);
vm.runInContext(html.slice(html.indexOf("function collegeBadgeDivision("),html.indexOf("function sportVisual(")),h);
vm.runInContext(html.slice(html.indexOf("function renderLoveTeamButtons("),html.indexOf("function renderGame(")),h);
function query(game){
  assert.equal(typeof h.matchupHistoryUrl,"function","History link builder is missing");
  const url=new URL(h.matchupHistoryUrl(game));
  assert.equal(url.origin,"https://www.google.com");
  assert.equal(url.pathname,"/search");
  assert.deepEqual([...url.searchParams.keys()],["q"]);
  return url.searchParams.get("q");
}
test("History uses full names and distinguishing sport or league, not display nicknames",()=>{
  const cases=[
    [{_sportKey:"nhl",away:"Los Angeles Kings",home:"Pittsburgh Penguins",homeNickname:"Pens"},"Los Angeles Kings vs Pittsburgh Penguins NHL head-to-head win loss history"],
    [{_sportKey:"nfl",away:"New York Giants",home:"Pittsburgh Steelers"},"New York Giants vs Pittsburgh Steelers NFL head-to-head win loss history"],
    [{_sportKey:"nba",away:"Dallas Mavericks",home:"Philadelphia 76ers"},"Dallas Mavericks vs Philadelphia 76ers NBA head-to-head win loss history"],
    [{_sportKey:"mlb",away:"Pittsburgh Pirates",home:"Chicago Cubs"},"Pittsburgh Pirates vs Chicago Cubs MLB head-to-head win loss history"],
    [{_sportKey:"ncaab",away:"Grambling State Tigers",home:"Duke Blue Devils"},"Grambling State Tigers vs Duke Blue Devils NCAA Men's Basketball head-to-head win loss history"],
    [{_sportKey:"ncaaw",away:"UConn Huskies",home:"Tennessee Lady Volunteers"},"UConn Huskies vs Tennessee Lady Volunteers NCAA Women's Basketball head-to-head win loss history"],
    [{_sportKey:"soccer",league:"Spanish LALIGA",away:"Real Madrid",home:"Atlético Madrid"},"Real Madrid vs Atlético Madrid Soccer Spanish LALIGA head-to-head win loss history"],
    [{_sportKey:"collegevolleyball",gender:"women",away:"Penn State",home:"Louisville"},"Penn State vs Louisville College Volleyball Women's head-to-head win loss history"],
    [{_sportKey:"tennis",league:"WTA",away:"Iga Świątek",home:"Coco Gauff"},"Iga Świątek vs Coco Gauff Tennis WTA head-to-head win loss history"],
    [{_sportKey:"mma",league:"UFC",away:"Fighter A",home:"Fighter B"},"Fighter A vs Fighter B MMA / UFC head-to-head win loss history"],
    [{_sportKey:"olympics",league:"Olympic Hockey",away:"Canada",home:"United States"},"Canada vs United States Olympics / Major Events Olympic Hockey head-to-head win loss history"],
    [{_sportKey:"ncaab",away:"Texas A&M",home:"St. John's"},"Texas A&M vs St. John's NCAA Men's Basketball head-to-head win loss history"]
  ];
  for(const [game,want] of cases)assert.equal(query(game),want);
});
test("History falls back to event results when no real pair is supplied",()=>{
  assert.equal(query({_sportKey:"golf",league:"PGA TOUR",name:"The Players Championship",away:"PGA TOUR",home:"The Players Championship"}),"The Players Championship Golf PGA TOUR past results history");
  assert.equal(query({_sportKey:"racing",series:"Formula 1",name:"British Grand Prix"}),"British Grand Prix Racing Formula 1 past results history");
  assert.equal(query({_sportKey:"boxing",name:"Championship bout",away:"Away",home:"Home"}),"Championship bout Boxing past results history");
  assert.equal(query({_sportKey:"olympics",name:"Women's 100m Final"}),"Women's 100m Final Olympics / Major Events past results history");
});
test("Every catalog sport can produce a history URL without additional network or storage APIs",()=>{
  const sports=vm.runInContext("SPORT_CATALOG",h);
  for(const sport of sports)assert.match(query({_sportKey:sport.id,name:"Example event"}),/Example event .+ past results history/,sport.id);
});
