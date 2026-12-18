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
function url(game,ai=true){
  assert.equal(typeof h.matchupTriviaUrl,"function","Trivia link builder is missing");
  const u=new URL(h.matchupTriviaUrl(game,ai));
  assert.equal(u.origin,"https://www.google.com");
  assert.equal(u.pathname,"/search");
  assert.equal(u.searchParams.get("udm"),ai?"50":null);
  assert.deepEqual([...u.searchParams.keys()].sort(),ai?["q","udm"]:["q"]);
  return u.searchParams.get("q");
}
test("Trivia passes the full matchup, league and five-question instructions to AI Mode",()=>{
  const game={_sportKey:"nhl",away:"Los Angeles Kings",home:"Pittsburgh Penguins",homeNickname:"Pens"};
  const prompt=url(game);
  assert.equal(prompt,"Los Angeles Kings vs Pittsburgh Penguins (NHL): 5 multiple-choice trivia questions, one at a time. Cite sources.");
  assert.ok(prompt.length < 120);
});
test("Trivia uses the proper gender and league and safely encodes special characters",()=>{
  for(const [game,subject] of [
    [{_sportKey:"ncaab",away:"Texas A&M",home:"St. John's"},"Texas A&M vs St. John's (NCAA Men's Basketball)"],
    [{_sportKey:"ncaaw",away:"UConn Huskies",home:"Tennessee Lady Volunteers"},"UConn Huskies vs Tennessee Lady Volunteers (NCAA Women's Basketball)"],
    [{_sportKey:"collegevolleyball",gender:"women",away:"Penn State",home:"Louisville"},"Penn State vs Louisville (College Volleyball Women's)"],
    [{_sportKey:"tennis",league:"WTA",away:"Iga Świątek",home:"Coco Gauff"},"Iga Świątek vs Coco Gauff (Tennis WTA)"],
    [{_sportKey:"soccer",league:"Spanish LALIGA",away:"Real Madrid",home:"Atlético Madrid"},"Real Madrid vs Atlético Madrid (Soccer Spanish LALIGA)"]
  ])assert.ok(url(game).includes(subject),subject);
});
test("Single events use event history rather than inventing opponents",()=>{
  const game={_sportKey:"golf",league:"PGA TOUR",away:"PGA TOUR",home:"The Players Championship",name:"The Players Championship"};
  assert.match(url(game),/The Players Championship \(Golf PGA TOUR\)/);
  assert.doesNotMatch(url(game),/PGA TOUR vs|head-to-head/);
  assert.match(url({_sportKey:"racing",series:"Formula 1",name:"British Grand Prix"}),/British Grand Prix \(Racing Formula 1\)/);
});
test("Regular search retains the matchup and does not require AI Mode",()=>{
  const game={_sportKey:"nhl",away:"Los Angeles Kings",home:"Pittsburgh Penguins"};
  assert.equal(url(game,false),"Los Angeles Kings vs Pittsburgh Penguins NHL multiple choice trivia questions and answers");
});
test("All sport tabs support on-demand trivia without storage or network access",()=>{
  const sports=vm.runInContext("SPORT_CATALOG",h);
  for(const sport of sports)assert.ok(url({_sportKey:sport.id,name:"Example event"}).includes("Example event"),sport.id);
});


test("The single Trivia button supports both search destinations without a visible fallback control",()=>{
  const game={_sportKey:"nhl",away:"Los Angeles Kings",home:"Pittsburgh Penguins"};
  for(const ai of [true,false]){
    const markup=h.renderTriviaLinks(game,ai);
    assert.equal((markup.match(/<a\b/g)||[]).length,1);
    assert.match(markup,/class="matchup-trivia"/);
    assert.doesNotMatch(markup,/class="trivia-fallback"/);
    const href=markup.match(/ href="([^"]*)"/)[1].replaceAll("&amp;","&");
    const alt=markup.match(/ data-alternate-url="([^"]*)"/)[1].replaceAll("&amp;","&");
    assert.equal(new URL(href).searchParams.get("udm"),ai?"50":null);
    assert.equal(new URL(alt).searchParams.get("udm"),ai?null:"50");
    assert.ok(href.includes("Los%20Angeles%20Kings"));
    assert.ok(alt.includes("Pittsburgh%20Penguins"));
  }
});


test("Fresh installs and unset or invalid saved preferences default to Standard Google search; explicit AI choices are retained",()=>{
  const start=html.indexOf('const triviaSearchSetting=document.getElementById("triviaSearchSetting");');
  const end=html.indexOf('const whatsOnViewSetting',start);
  assert.ok(start>=0&&end>start);
  for(const [saved,expected] of [[null,"web"],["","web"],["unknown","web"],["web","web"],["ai","ai"]]){
    const setting={value:null,addEventListener(type,listener){assert.equal(type,"change");this.change=listener}};
    let persisted=saved,writes=0;
    const ctx=vm.createContext({document:{getElementById:()=>setting,querySelectorAll:()=>[]},localStorage:{getItem:()=>persisted,setItem:(key,value)=>{assert.equal(key,"wtg-trivia-search");persisted=value;writes++}}});
    vm.runInContext(html.slice(start,end),ctx);
    assert.equal(setting.value,expected);
    assert.equal(writes,0);
    const alternate=expected==="ai"?"web":"ai";
    setting.value=alternate;setting.change();
    assert.equal(persisted,alternate);
    setting.value="web";setting.change();
    assert.equal(persisted,"web");
  }
});

test("Trivia URL helper defaults to the ordinary web search",()=>{
  const game={_sportKey:"nhl",away:"Seattle Kraken",home:"Pittsburgh Penguins"};
  const u=new URL(h.matchupTriviaUrl(game));
  assert.equal(u.searchParams.get("udm"),null);
  assert.equal(u.searchParams.get("q"),"Seattle Kraken vs Pittsburgh Penguins NHL multiple choice trivia questions and answers");
});


function triviaLink(game,mode="web"){
  const {pair}=h.matchupSearchContext(game);
  return {href:h.matchupTriviaUrl(game,mode==="ai"),dataset:{triviaSport:game._sportKey,triviaPair:String(pair),triviaMode:mode,triviaWebBase:h.matchupTriviaUrl(game,false),triviaAiBase:h.matchupTriviaUrl(game,true)},setAttribute(key,value){assert.equal(key,"href");this.href=value}};
}
test("Every sport has varied categories and the previous category is excluded even with deterministic randomness",()=>{
  for(const sport of vm.runInContext("SPORT_CATALOG",h)){
    const options=h.triviaCategoryOptions(sport.id,true);
    assert.ok(options.length>=8,sport.id);
    const first=h.chooseTriviaCategory(sport.id,true,"",()=>0);
    const second=h.chooseTriviaCategory(sport.id,true,first,()=>0);
    assert.notEqual(first,second);
    assert.ok(options.includes(second));
  }
  assert.ok(h.triviaCategoryOptions("golf",false).includes("major tournament history"));
  assert.ok(!h.triviaCategoryOptions("golf",false).includes("head-to-head history"));
  assert.ok(h.triviaCategoryOptions("nhl",true).includes("goalies and scoring records"));
});
test("Trivia activation varies the query without changing the destinations, matching categories across modes",()=>{
  const game={_sportKey:"nhl",away:"Seattle Kraken",home:"Pittsburgh Penguins"};
  const link=triviaLink(game);
  const first=h.randomizeTriviaLink(link,()=>0);
  const web=new URL(link.href),ai=new URL(link.dataset.alternateUrl);
  assert.equal(web.origin,"https://www.google.com");assert.equal(web.pathname,"/search");assert.equal(web.searchParams.get("udm"),null);
  assert.equal(web.searchParams.get("q"),"Seattle Kraken vs Pittsburgh Penguins NHL "+first+" multiple choice trivia questions and answers");
  assert.equal(ai.searchParams.get("udm"),"50");assert.ok(ai.searchParams.get("q").includes(first));
  const second=h.randomizeTriviaLink(link,()=>0);
  assert.notEqual(second,first);
  assert.ok(!new URL(link.href).searchParams.get("q").includes(first));
  link.dataset.triviaMode="ai";
  const third=h.randomizeTriviaLink(link,()=>0);
  assert.notEqual(third,second);
  assert.equal(new URL(link.href).searchParams.get("udm"),"50");
  assert.equal(new URL(link.dataset.alternateUrl).searchParams.get("udm"),null);
  assert.equal(link.dataset.triviaCategory,third);
});
test("Rendering does not select random categories; only trivia activation does",()=>{
  const game={_sportKey:"nba",away:"Knicks",home:"Celtics"};
  const before=vm.runInContext("lastTriviaCategory",h);
  const first=h.renderTriviaLinks(game,false);
  assert.equal(first,h.renderTriviaLinks(game,false));
  assert.equal(vm.runInContext("lastTriviaCategory",h),before);
  const link=triviaLink(game);
  h.handleTriviaActivation({type:"click",target:{closest:()=>null}});
  assert.equal(vm.runInContext("lastTriviaCategory",h),before);
  h.handleTriviaActivation({type:"click",target:{closest:()=>link}});
  assert.notEqual(link.dataset.triviaCategory,before);
});

test("Category menus cover every sport, distinguish standalone events and safely reuse existing competitor logos",()=>{
  for(const sport of vm.runInContext("SPORT_CATALOG",h)){
    const event=h.triviaMenuContext({_sportKey:sport.id,name:"Example event"});
    assert.equal(event.subject,"Example event",sport.id);
    assert.equal(event.sides.length,0,sport.id);
    const topics=Array.from(h.triviaMenuTopics(event),entry=>entry[0]);
    assert.ok(topics.includes("Event history"),sport.id);
    assert.ok(!topics.includes("Players on both teams"),sport.id);
    const matchup=h.triviaMenuContext({_sportKey:sport.id,away:"Alpha",home:"Beta"});
    assert.equal(matchup.sides.length,2,sport.id);
    assert.ok(Array.from(h.triviaMenuTopics(matchup),entry=>entry[0]).includes("Matchup history"),sport.id);
  }
  const game={_sportKey:"nhl",away:"Seattle Kraken",home:"Pittsburgh Penguins",awayLogo:"https://a.espncdn.com/i/team.png",homeLogo:"https://untrusted.example/logo.png"};
  const meta=h.triviaMenuContext(game);
  assert.equal(meta.sides[0].logo,game.awayLogo);
  assert.equal(meta.sides[1].logo,"");
  for(const ai of [false,true]){
    const target=new URL(h.triviaSubjectUrl(meta.sides[0].name,meta.context,ai));
    assert.equal(target.searchParams.get("udm"),ai?"50":null);
    assert.match(target.searchParams.get("q"),/Seattle Kraken.*NHL/);
    assert.doesNotMatch(target.searchParams.get("q"),/Penguins/);
  }
  const tennis=h.triviaMenuContext({_sportKey:"tennis",league:"WTA",away:"Iga Świątek",home:"Coco Gauff"});
  assert.ok(!Array.from(h.triviaMenuTopics(tennis),entry=>entry[0]).includes("Players on both teams"));
  const race=h.triviaMenuContext({_sportKey:"racing",series:"Formula 1",name:"British Grand Prix"});
  assert.equal(race.sides.length,0);
  assert.ok(Array.from(h.triviaMenuTopics(race),entry=>entry[0]).includes("Drivers and circuits"));
  assert.equal(h.triviaMenuContext({_sportKey:"nhl",away:"TBD",home:"Penguins"}).sides.length,0);
});

test("Hold is canceled by movement and release; only a completed activation opens a menu",()=>{
  let callback,opened=0,canceled=0;
  const ctx=vm.createContext({setTimeout(fn,delay){assert.equal(delay,500);callback=fn;return 1},clearTimeout(){callback=null;canceled++}});
  const source=html.slice(html.indexOf("let triviaHold=null"),html.indexOf("function triviaLinkLabel("));
  vm.runInContext(source,ctx);
  ctx.openTriviaMenu=()=>opened++;
  const link={isConnected:true},event={button:0,isPrimary:true,pointerId:1,clientX:20,clientY:20,target:{closest:()=>link}};
  ctx.startTriviaHold(event);
  ctx.moveTriviaHold({...event,clientY:45});
  assert.equal(callback,null);
  ctx.startTriviaHold(event);
  ctx.cancelTriviaHold();
  assert.equal(callback,null);
  ctx.startTriviaHold(event);
  callback();
  assert.equal(opened,1);
  let suppressed=0;
  ctx.handleTriviaActivation({type:"click",detail:1,preventDefault(){suppressed++},stopImmediatePropagation(){}});
  assert.equal(suppressed,1);
  assert.ok(canceled>=3);
});

test("Individual categories cover every configured sport without matchup-only topics",()=>{
  for(const sport of vm.runInContext("SPORT_CATALOG",h)){
    const meta=h.triviaMenuContext({_sportKey:sport.id,away:"Alpha Team",home:"Beta Team"});
    const topics=Array.from(h.triviaTeamTopics(meta),entry=>entry[1]);
    assert.ok(topics.length>=7,sport.id);
    assert.equal(new Set(topics).size,topics.length,sport.id);
    assert.ok(topics.includes("records and milestones"),sport.id);
    assert.ok(!topics.some(topic=>/head-to-head|both teams|matchup history/.test(topic)),sport.id);
    const first=h.chooseTeamTriviaCategory(meta,"",()=>0);
    const second=h.chooseTeamTriviaCategory(meta,first,()=>0);
    assert.notEqual(first,second,sport.id);
    for(const ai of [false,true])for(const side of meta.sides){
      const target=new URL(h.triviaCategoryUrl(h.triviaSubjectUrl(side.name,meta.context,ai),first));
      assert.equal(target.searchParams.get("udm"),ai?"50":null);
      assert.ok(target.searchParams.get("q").includes(side.name));
      assert.ok(target.searchParams.get("q").includes(first));
      assert.ok(!target.searchParams.get("q").includes(meta.sides.find(s=>s!==side).name));
    }
  }
});
test("Specific team topics reflect league, college program, and individual competitor",()=>{
  const topics=sport=>Array.from(h.triviaTeamTopics({sport}),item=>item[1]);
  assert.ok(topics("nhl").includes("Stanley Cup championships"));
  assert.ok(topics("nfl").includes("Super Bowl history"));
  assert.ok(topics("mlb").includes("World Series history"));
  assert.ok(topics("ncaaw").includes("program history"));
  assert.ok(topics("ncaaw").includes("coaches and recruiting"));
  assert.ok(topics("soccer").includes("transfers and coaches"));
  assert.ok(topics("racing").includes("drivers and circuits"));
  assert.ok(topics("tennis").includes("career history"));
  assert.ok(!topics("tennis").includes("trades and draft picks"));
});
test("Team hold dispatches to submenu and suppresses the subsequent click",()=>{
  let callback,teamOpened=0,matchOpened=0;
  const ctx=vm.createContext({setTimeout(fn){callback=fn;return 1},clearTimeout(){callback=null}});
  vm.runInContext(html.slice(html.indexOf("let triviaHold=null"),html.indexOf("function triviaLinkLabel(")),ctx);
  ctx.openTriviaMenu=()=>matchOpened++;
  ctx.openTeamTriviaMenu=()=>teamOpened++;
  const link={isConnected:true,dataset:{triviaSide:"1"}},event={button:0,isPrimary:true,pointerId:1,clientX:20,clientY:20,target:{closest:()=>link}};
  ctx.startTriviaHold(event);
  ctx.moveTriviaHold({...event,clientY:44});
  assert.equal(callback,null);
  ctx.startTriviaHold(event);callback();
  assert.equal(teamOpened,1);assert.equal(matchOpened,0);
  let suppressed=0;
  ctx.handleTriviaActivation({type:"click",detail:1,preventDefault(){suppressed++},stopImmediatePropagation(){}});
  assert.equal(suppressed,1);
  ctx.handleTriviaKey({...event,key:"ArrowDown",preventDefault(){}});
  assert.equal(teamOpened,2);
});
