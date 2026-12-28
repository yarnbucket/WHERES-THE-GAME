import { launchVerifiedBrowser } from "./browser-runtime.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const FRONTEND = "https://yarnbucket.github.io/WHERES-THE-GAME/";
const BACKEND = "https://wheres-the-game.onrender.com";
const TEST_DATE = "20260912";
const browser = await launchVerifiedBrowser();
const rugbyRequest = url => {
  const u = new URL(url);
  return u.origin === BACKEND && u.pathname === "/resolve" &&
    u.searchParams.get("sport") === "rugby" && u.searchParams.get("date") === TEST_DATE;
};

async function checkBrowser(fixture = null) {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, serviceWorkers: "block" });
  const page = await context.newPage();
  try {
    await page.addInitScript(() => localStorage.setItem("wtg-viewing-mode", "standard"));
    let intercepted = 0;
    if (fixture) {
      await context.route(url => rugbyRequest(url.toString()), async route => {
        intercepted++;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: { "access-control-allow-origin": new URL(FRONTEND).origin },
          body: JSON.stringify(fixture)
        });
      });
    }
    await page.goto(`${FRONTEND}?e2e=${Date.now()}`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForFunction(() => typeof loadGames === "function", null, { timeout: 20000 });
    // Allow initial app loading to settle before switching to the target sport.
    await page.waitForLoadState("networkidle", { timeout: 60000 });
    const [response] = await Promise.all([
      page.waitForResponse(res => rugbyRequest(res.url()), { timeout: 45000 }),
      page.evaluate(async () => {
        selectedViewingMode = "standard";
        selectedSport = "rugby";
        selectedDate = new Date("2026-09-12T12:00:00-04:00");
        favoritesOnly = false;
        activeCollegeFilter = "all";
        activeProFilter = "all";
        renderSportTabs();
        renderCollegeFilter();
        renderProFilter();
        await loadGames();
      })
    ]);
    assert.ok(response.ok(), `Rugby browser API HTTP ${response.status()}`);
    const data = await response.json();
    assert.equal(data.status, "ok");
    assert.equal(data.sport, "rugby");
    assert.equal(data.date, TEST_DATE);
    assert.ok(Array.isArray(data.games) && data.games.length > 0);
    assert.equal(data.count, data.games.length);
    // The public UI deliberately hides completed games, even on historical dates.
    const expected = await page.evaluate(games => games.filter(game => !isCompletedGame(game)).length, data.games);
    const result = await page.evaluate(() => ({
      cardCount: document.querySelectorAll("#gamesList .game-card").length,
      title: document.getElementById("scheduleTitle")?.textContent || "",
      status: document.getElementById("status")?.textContent || "",
      statusVisible: getComputedStyle(document.getElementById("status")).display !== "none"
    }));
    assert.match(result.title, /Rugby/i);
    assert.equal(result.cardCount, expected, "Live UI card count differs from eligible API games");
    if (expected === 0) {
      assert.ok(result.statusVisible && /0 match.*viewing mode/i.test(result.status), "Completed-game filtering must show an explicit empty state");
    } else {
      assert.ok(!result.statusVisible, "Unexpected visible error or loading message");
    }
    if (fixture) {
      assert.ok(intercepted > 0, "Controlled fixture did not reach the browser");
      assert.equal(result.cardCount, 1);
      const card = await page.locator("#gamesList .game-card").innerText();
      assert.match(card, /Japan/i);
      assert.match(card, /United States|USA/i);
      assert.match(card, /Paramount\+/i);
      console.log("WTG BROWSER FIXTURE PASS: Japan-USA and Paramount+ rendered on one card.");
    } else {
      console.log(`WTG LIVE BROWSER PASS: ${data.count} API games, ${result.cardCount} eligible cards; no historical provider is forced.`);
    }
  } finally {
    await context.close();
  }
}

// Resize the same touch page so a stale landscape style cannot survive rotation.
async function checkTabletRotation(page) {
  async function measure(width, height, wide, expectedLogo = wide ? 20 : 16) {
    await page.setViewportSize({width, height});
    const sizes = await page.evaluate(() => {
      const box = selector => document.querySelector(selector).getBoundingClientRect();
      const team = document.querySelector(".compact-team");
      return {
        mode: document.documentElement.dataset.wtgLayout,
        controls: box("#scheduleViewToggle").width,
        header: box(".whats-compact-section .whats-schedule-sticky").width,
        row: box(".compact-schedule .compact-game").width,
        height: box(".compact-game > summary").height,
        font: getComputedStyle(team).fontSize,
        logo: box(".compact-team .team-mark").width,
        overflow: document.documentElement.scrollWidth > innerWidth
      };
    });
    const expected = wide ? sizes.controls : Math.min(760, sizes.controls);
    assert.equal(sizes.mode, "auto");
    assert.ok(!sizes.overflow && Math.abs(sizes.header-expected)<1 && Math.abs(sizes.row-expected)<1,
      JSON.stringify({width, height, sizes}));
    assert.equal(sizes.font, wide ? "14px" : "12px");
    assert.equal(sizes.logo, expectedLogo, `Team mark at ${width}x${height}`);
    return sizes;
  }
  const portrait = await measure(768, 1024, false);
  const landscape = await measure(1024, 768, true);
  assert.equal(landscape.height, portrait.height, "Keep compact row density");
  assert.deepEqual(await measure(768, 1024, false), portrait);
  await measure(1024, 1366, false);
  await measure(1366, 1024, true);
  await measure(932, 430, false);
  // Existing phone rules use larger marks at 390px and below.
  await measure(390, 844, false, 36);
  console.log("WTG TOUCH LAYOUT PASS: tablet rotation, compact height, large portrait and phone widths.");
}

// Exercise the reconciler with actual DOM nodes at phone, tablet and desktop widths.
async function checkScheduleReconciliation() {
  for (const {width,height,hasTouch=false} of [{width:412,height:915},{width:360,height:800},{width:1440,height:900},{width:1024,height:768,hasTouch:true}]) {
    const viewport = {width,height};
    const context = await browser.newContext({ viewport, hasTouch, serviceWorkers: "block" });
    const page = await context.newPage();
    try {
      // PR validation exercises the candidate HTML without requiring production
      // deployment. Post-merge validation exercises the actual published file.
      if(process.env.GITHUB_EVENT_NAME==="pull_request"){
        const candidate=readFileSync(new URL("../app.html",import.meta.url),"utf8");
        await context.route(url=>url.origin===new URL(FRONTEND).origin&&url.pathname===new URL("app.html",FRONTEND).pathname,
          route=>route.fulfill({status:200,contentType:"text/html; charset=utf-8",body:candidate}));
      }
      await page.goto(`${FRONTEND}?reconcile=${Date.now()}`, { waitUntil: "domcontentloaded", timeout: 60000 });
      await page.waitForFunction(() => typeof reconcileWhatsOnSection === "function", null, { timeout: 20000 });
      const result = await page.evaluate(() => {
        // Cancel the automatic initial scan for this isolated test page.
        whatsOnLoadGeneration++;
        nextWhatsOnFetch=Infinity;
        selectedSport="whats-on";
        selectedDate=new Date();
        selectedViewingMode="standard";
        scheduleView="today";
        favoritesOnly=false;
        whatsOnView="compact";
        whatsOnSort="time";
        showEspnPlus=true;
        const start=new Date(Date.now()+3600000).toISOString();
        const game=(id,away,home)=>({id,_sportKey:"nba",sport:"NBA",name:away+" at "+home,away,home,
          startTime:start,status:"Scheduled",network:"ESPN",broadcast:"ESPN",
          awayLogo:"https://a.espncdn.com/i/teamlogos/nba/500/ny.png",
          homeLogo:"https://a.espncdn.com/i/teamlogos/nba/500/bos.png"});
        const initial=[{...game("phase2-a","New York Knicks","Boston Celtics"),awayNickname:"Knicks",homeNickname:"Celtics"},game("phase2-b","Chicago Bulls","Miami Heat")];
        gamesList.innerHTML="";
        currentGames=initial;
        renderWhatsOn(currentGames);
        const rows=[...gamesList.querySelectorAll(".compact-game")];
        if(rows.length!==2)return {rowCount:rows.length};
        const first=rows.find(row=>row.dataset.compactGame.includes("phase2-a"));
        const other=rows.find(row=>row!==first);
        const logo=first.querySelector("img.team-logo");
        first.open=true;
        logo.style.visibility="visible";
        const geometry=row=>Object.fromEntries(["summary",".compact-time",".compact-matchup",".compact-channel",".compact-game-details",".compact-additional-network",".card-love-teams"].map(selector=>{
          const box=row.querySelector(selector).getBoundingClientRect();
          return [selector,{x:box.x,width:box.width,height:box.height}];
        }));
        const beforeGeometry=geometry(first);
        const next=[{...initial[0],status:"First Half",awayScore:12,homeScore:10},initial[1]];
        currentGames=next;
        renderWhatsOn(currentGames);
        const after=[...gamesList.querySelectorAll(".compact-game")];
        const updated=after.find(row=>row.dataset.compactGame.includes("phase2-a"));
        const afterGeometry=geometry(updated);
        const scoreText=updated.querySelector(".compact-time").textContent;
        const marker=updated.querySelector(".compact-time b");
        // Stress the widest ordinary basketball score without increasing the row size.
        currentGames=[{...next[0],status:"Second Half",awayScore:128,homeScore:117},next[1]];
        renderWhatsOn(currentGames);
        const scoreRow=gamesList.querySelector('[data-compact-game="'+updated.dataset.compactGame+'"]');
        const scoreGeometry=geometry(scoreRow);
        const scoreEl=scoreRow.querySelector(".compact-live-score");
        const scoreFits=scoreEl.scrollWidth<=scoreEl.clientWidth+1;
        // The LIVE text lives inside the time slot; nothing is inserted into the header grid.
        const sameGeometry=(from,to)=>Object.entries(from).every(([key,value])=>
          ["x","width",...(key==="summary"||key===".compact-game-details"||key===".compact-time"?["height"]:[])].every(field=>Math.abs(value[field]-to[key][field])<1));
        const stableLayout=sameGeometry(beforeGeometry,afterGeometry)&&sameGeometry(beforeGeometry,scoreGeometry);
        const scoreRowStable=scoreRow===updated&&scoreRow.querySelector("img.team-logo")===logo;
        const scoreMarkerFit=marker&&marker.closest(".compact-time")&&marker.textContent==="LIVE"&&!updated.querySelector(".game-live-badge");
        developerModeSetting.checked=false;
        developerModeSetting.dispatchEvent(new Event("change"));
        showScheduleProgress("Checking core sports…",50);
        const normalHidden=getComputedStyle(statusBox).display==="none";
        developerModeSetting.checked=true;
        developerModeSetting.dispatchEvent(new Event("change"));
        const diagnostics=statusBox.classList.contains("schedule-progress")&&statusBox.textContent.includes("50%");
        hideStatus();
        return {rowCount:after.length,stableRow:updated===first,stableOther:after.includes(other),
          stableLogo:updated.querySelector("img.team-logo")===logo,open:updated.open,
          score:scoreText,largeScore:scoreEl.textContent,scoreFits,stableLayout,scoreMarkerFit,scoreRowStable,
          beforeGeometry,afterGeometry,scoreGeometry,normalHidden,diagnostics};
      });
      assert.equal(result.rowCount,2);
      assert.ok(result.stableRow&&result.stableOther&&result.stableLogo&&result.open,JSON.stringify(result));
      assert.match(result.score,/LIVE.*12.*10/s);
      assert.equal(result.largeScore,"128–117");
      assert.ok(result.scoreFits&&result.stableLayout&&result.scoreMarkerFit&&result.scoreRowStable,JSON.stringify(result));
      assert.ok(result.normalHidden&&result.diagnostics,JSON.stringify(result));
      console.log(`WTG LIVE SCORE LAYOUT PASS: ${viewport.width}px, first/second half, three-digit score, fixed row and compact details geometry.`);
      console.log(`WTG STARTUP RECONCILIATION PASS: ${viewport.width}px, stable rows, logos, expanded cards, live score and developer toggle.`);

      if (hasTouch) {
        await checkTabletRotation(page);
        continue;
      }

      // History must stay in the expanded card, not change the compact schedule.
      const historyLayout=await page.evaluate(()=>{
        const row=gamesList.querySelector(".compact-game[open]");
        const history=row?.querySelector(".matchup-history");
        if(!history)return {present:false};
        const actions=history.parentElement;
        const trivia=actions.querySelector(".matchup-trivia");
        if(!trivia)return {present:false};
        const card=row.querySelector(".compact-game-details");
        const noDuplicate=!!card&&!card.querySelector(".matchup,.team-mark,.team-logo,.card-top,.directv-box,.favorite,.game-time,.live-team-score")&&row.querySelectorAll("img.team-logo").length===2;
        const networkOnce=(card.textContent.match(/ESPN/g)||[]).length===1;
        const rect=history.getBoundingClientRect(), parent=actions.getBoundingClientRect();
        const favorites=[...actions.querySelectorAll(".love-team-button")];
        const controls=[...favorites,trivia,history];
        const contains=controls.every(el=>{const r=el.getBoundingClientRect();return r.right<=parent.right+1&&r.left>=parent.left-1&&r.height>=36;});
        const sameLine=controls.every(el=>Math.abs(el.getBoundingClientRect().top-rect.top)<1);
        const rightAligned=parent.right-rect.right<=10;
        const correctOrder=controls.every((el,i)=>i===0||el.getBoundingClientRect().left>=controls[i-1].getBoundingClientRect().right-1);
        const onlyFour=actions.children.length===4&&actions.lastElementChild===history&&trivia.previousElementSibling===favorites[1];
        const separated=controls.every((el,i)=>controls.slice(i+1).every(other=>{
          const a=el.getBoundingClientRect(),b=other.getBoundingClientRect();
          return a.right<=b.left+1||b.right<=a.left+1||a.bottom<=b.top+1||b.bottom<=a.top+1;
        }));
        developerModeSetting.checked=false;
        developerModeSetting.dispatchEvent(new Event("change"));
        const visibleWithDeveloperOff=controls.every(el=>el.getBoundingClientRect().height>=36);
        row.open=false;
        const hiddenWhenCollapsed=row.getBoundingClientRect().height<row.querySelector("summary").getBoundingClientRect().height+3;
        row.open=true;
        return {present:true,noDuplicate,networkOnce,contains,sameLine,rightAligned,correctOrder,onlyFour,separated,visibleWithDeveloperOff,hiddenWhenCollapsed,
          triviaUrl:trivia.href,fallbackUrl:trivia.dataset.alternateUrl,triviaTarget:trivia.target,triviaRel:trivia.rel,
          target:history.target,rel:history.rel,query:new URL(history.href).searchParams.get("q"),
          inCard:card.contains(history),favorites:favorites.length};
      });
      assert.ok(historyLayout.present&&historyLayout.noDuplicate&&historyLayout.networkOnce&&historyLayout.contains&&historyLayout.sameLine&&historyLayout.rightAligned&&historyLayout.correctOrder&&historyLayout.onlyFour&&historyLayout.separated&&historyLayout.inCard&&historyLayout.visibleWithDeveloperOff&&historyLayout.hiddenWhenCollapsed,JSON.stringify(historyLayout));
      assert.equal(historyLayout.favorites,2);
      assert.equal(historyLayout.query,"New York Knicks vs Boston Celtics NBA head-to-head win loss history");
      assert.equal(historyLayout.target,"_blank");
      assert.match(historyLayout.rel,/noopener/);
      assert.match(historyLayout.rel,/noreferrer/);
      // Intercept only the external destination; exercise real link navigation and preserve the schedule.
      await context.route("https://www.google.com/search?**",route=>route.fulfill({status:200,contentType:"text/html",body:"History search test"}));
      const originalUrl=page.url();
      const [popup]=await Promise.all([page.waitForEvent("popup"),page.locator(".compact-game[open] .matchup-history").click()]);
      await popup.waitForLoadState("domcontentloaded");
      assert.equal(new URL(popup.url()).searchParams.get("q"),historyLayout.query);
      assert.equal(page.url(),originalUrl);
      assert.equal(await page.locator(".compact-game[open]").count(),1);
      await popup.close();
      console.log(`WTG MATCHUP HISTORY PASS: ${viewport.width}px, right-aligned action, preserved card and separate search.`);

      // Both trivia destinations are ordinary links. The test intercepts Google,
      // not the app, and confirms the separate tab preserves the expanded game.
      const webUrl=new URL(historyLayout.triviaUrl),aiUrl=new URL(historyLayout.fallbackUrl);
      assert.equal(aiUrl.searchParams.get("udm"),"50");
      assert.equal(aiUrl.searchParams.get("q"),"New York Knicks vs Boston Celtics (NBA): 5 multiple-choice trivia questions, one at a time. Cite sources.");
      assert.equal(webUrl.searchParams.get("udm"),null);
      assert.equal(webUrl.searchParams.get("q"),"New York Knicks vs Boston Celtics NBA multiple choice trivia questions and answers");
      assert.equal(historyLayout.triviaTarget,"_blank");
      assert.match(historyLayout.triviaRel,/noopener/);assert.match(historyLayout.triviaRel,/noreferrer/);
      const openTrivia=async ai=>{
        const link=page.locator(".compact-game[open] .matchup-trivia");
        const [triviaPopup]=await Promise.all([page.waitForEvent("popup"),link.click()]);
        await triviaPopup.waitForLoadState("domcontentloaded");
        const result=await link.evaluate(a=>({href:a.href,alternate:a.dataset.alternateUrl,category:a.dataset.triviaCategory}));
        const opened=new URL(triviaPopup.url()),alternate=new URL(result.alternate);
        assert.equal(opened.href,result.href);
        assert.equal(opened.searchParams.get("udm"),ai?"50":null);
        assert.equal(alternate.searchParams.get("udm"),ai?null:"50");
        assert.ok(result.category);
        assert.ok(opened.searchParams.get("q").includes(result.category));
        assert.ok(alternate.searchParams.get("q").includes(result.category));
        assert.ok(opened.searchParams.get("q").includes("New York Knicks vs Boston Celtics"));
        assert.equal(page.url(),originalUrl);
        assert.equal(await page.locator(".compact-game[open]").count(),1);
        await triviaPopup.close();
        return result;
      };
      const firstTrivia=await openTrivia(false),secondTrivia=await openTrivia(false);
      assert.notEqual(firstTrivia.category,secondTrivia.category);
      const switchMode=await page.evaluate(()=>{
        const row=gamesList.querySelector(".compact-game[open]"),link=row.querySelector(".matchup-trivia");
        const history=row.querySelector(".matchup-history"),oldHistory=history.href;
        const defaultMode=triviaSearchSetting.value;
        triviaSearchSetting.value="ai";
        triviaSearchSetting.dispatchEvent(new Event("change"));
        const newMarkup=renderTriviaLinks(currentGames[0]);
        return {defaultMode,persisted:localStorage.getItem("wtg-trivia-search"),
          sameNode:row.querySelector(".matchup-trivia")===link,open:row.open,
          historyUnchanged:history.href===oldHistory,href:link.href,
          newRenderUsesAI:newMarkup.includes('data-trivia-mode="ai"')};
      });
      assert.equal(switchMode.defaultMode,"web");
      assert.equal(switchMode.persisted,"ai");
      assert.equal(switchMode.href,secondTrivia.alternate);
      assert.ok(switchMode.sameNode&&switchMode.open&&switchMode.historyUnchanged&&switchMode.newRenderUsesAI,JSON.stringify(switchMode));
      const aiTrivia=await openTrivia(true);
      assert.notEqual(aiTrivia.category,secondTrivia.category);
      const restored=await page.evaluate(()=>{
        triviaSearchSetting.value="web";
        triviaSearchSetting.dispatchEvent(new Event("change"));
        return {href:gamesList.querySelector(".compact-game[open] .matchup-trivia").href,mode:localStorage.getItem("wtg-trivia-search")};
      });
      assert.equal(restored.href,aiTrivia.alternate);
      assert.equal(restored.mode,"web");
      const triviaLink=page.locator(".compact-game[open] .matchup-trivia");
      const dialog=page.locator("#triviaDialog");
      let unexpectedPopup=0;
      const countPopup=()=>unexpectedPopup++;
      page.on("popup",countPopup);
      await triviaLink.click({delay:650});
      await dialog.waitFor({state:"visible"});
      assert.equal(unexpectedPopup,0,"Long press must not open Google");
      assert.equal(await dialog.locator(".trivia-team").count(),2);
      assert.match(await dialog.innerText(),/New York Knicks trivia/);
      assert.match(await dialog.innerText(),/Boston Celtics trivia/);
      assert.match(await dialog.innerText(),/Players on both teams/);
      assert.equal(await page.locator(".compact-game[open]").count(),1);
      const sheetBounds=await dialog.boundingBox();
      assert.ok(sheetBounds.width<=viewport.width&&sheetBounds.y>=0&&sheetBounds.y+sheetBounds.height<=viewport.height+1);
      // Both teams expose a nested category sheet without triggering a search on hold.
      for(const [index,team,opponent] of [[0,"New York Knicks","Boston Celtics"],[1,"Boston Celtics","New York Knicks"]]){
        await dialog.locator(".trivia-team").nth(index).click({delay:650});
        assert.equal(unexpectedPopup,0,"Team long press must not launch Google");
        assert.match(await dialog.locator("#triviaSubject").innerText(),new RegExp(team));
        assert.match(await dialog.innerText(),/Franchise \/ team history/);
        assert.match(await dialog.innerText(),/Scoring and assists records/);
        assert.doesNotMatch(await dialog.innerText(),/Players on both teams/);
        assert.equal(await dialog.locator(".trivia-team").count(),0);
        for(const topic of await dialog.locator(".trivia-topic").all()){
          const q=new URL(await topic.getAttribute("href")).searchParams.get("q");
          assert.ok(q.includes(team));assert.ok(!q.includes(opponent));
        }
        await dialog.locator(".trivia-back").click();
        assert.equal(await dialog.locator(".trivia-team").count(),2);
        assert.equal(await dialog.locator(".trivia-team").nth(index).evaluate(el=>el===document.activeElement),true);
      }
      page.off("popup",countPopup);
      const [teamPopup]=await Promise.all([page.waitForEvent("popup"),dialog.locator(".trivia-team").first().click()]);
      await teamPopup.waitForLoadState("domcontentloaded");
      const teamQuery=new URL(teamPopup.url()).searchParams.get("q");
      assert.match(teamQuery,/New York Knicks.*NBA/);
      assert.doesNotMatch(teamQuery,/Boston Celtics/);
      await teamPopup.close();
      await dialog.waitFor({state:"hidden"});
      await triviaLink.click({button:"right"});
      await dialog.waitFor({state:"visible"});
      await page.keyboard.press("Escape");
      await dialog.waitFor({state:"hidden"});
      await triviaLink.focus();
      await page.keyboard.press("ArrowDown");
      await dialog.waitFor({state:"visible"});
      await dialog.locator("#triviaClose").click();
      await dialog.waitFor({state:"hidden"});
      assert.equal(await page.locator(".compact-game[open]").count(),1);
      await page.evaluate(()=>{
        triviaSearchSetting.value="ai";
        triviaSearchSetting.dispatchEvent(new Event("change"));
      });
      await triviaLink.focus();
      await page.keyboard.press("ArrowDown");
      await dialog.waitFor({state:"visible"});
      const aiTeam=new URL(await dialog.locator(".trivia-team").last().getAttribute("href"));
      assert.equal(aiTeam.searchParams.get("udm"),"50");
      assert.match(aiTeam.searchParams.get("q"),/Boston Celtics/);
      assert.doesNotMatch(aiTeam.searchParams.get("q"),/New York Knicks/);
      await dialog.locator(".trivia-team").last().focus();
      await page.keyboard.press("ArrowDown");
      const randomTeam=dialog.locator("[data-trivia-team-random]");
      assert.equal(await randomTeam.count(),1);
      const [randomPopup]=await Promise.all([page.waitForEvent("popup"),randomTeam.click()]);
      await randomPopup.waitForLoadState("domcontentloaded");
      const randomUrl=new URL(randomPopup.url());
      assert.equal(randomUrl.searchParams.get("udm"),"50");
      assert.match(randomUrl.searchParams.get("q"),/Boston Celtics.*NBA/);
      assert.doesNotMatch(randomUrl.searchParams.get("q"),/New York Knicks/);
      assert.ok(randomUrl.searchParams.get("q")!==aiTeam.searchParams.get("q"));
      await randomPopup.close();
      await dialog.waitFor({state:"hidden"});
      await page.evaluate(()=>{
        triviaSearchSetting.value="web";
        triviaSearchSetting.dispatchEvent(new Event("change"));
      });
      console.log(`WTG TRIVIA SELECTOR PASS: ${viewport.width}px, hold, team links, right click, keyboard, mode, and expanded card preserved.`);
      console.log(`WTG SMART TRIVIA PASS: ${viewport.width}px, random non-repeating categories, standard search default, optional AI Mode, far-right History and stable card.`);

      // A saved snapshot is diagnostic information, not a permanent spacer.
      const compactLayout = await page.evaluate(() => {
        const toggleDeveloper = enabled => {
          developerModeSetting.checked=enabled;
          developerModeSetting.dispatchEvent(new Event("change"));
        };
        toggleDeveloper(false);
        hideStatus();
        currentGames=currentGames.map(game=>({...game,_snapshotUpdatedAt:new Date().toISOString()}));
        renderWhatsOn(currentGames);
        const row=gamesList.querySelector(".compact-game");
        row.open=false;
        const note=gamesList.querySelector(".schedule-snapshot-note");
        const visible=()=>note.getBoundingClientRect().height>0;
        const rowTop=()=>row.getBoundingClientRect().top;
        const normalHidden=!visible(),normalTop=rowTop();
        const measurements=Object.fromEntries([".header",".game-search",".sport-tabs",".date-row",".schedule-view-toggle",".whats-schedule-sticky"].map(selector=>{
          const rect=document.querySelector(selector).getBoundingClientRect();
          return [selector,Math.round(rect.height)];
        }));
        toggleDeveloper(true);
        const developerVisible=visible()&&/Saved schedule/.test(note.textContent);
        const developerTop=rowTop();
        toggleDeveloper(false);
        const restored=!visible()&&Math.abs(rowTop()-normalTop)<1;
        const stableRow=gamesList.querySelector(".compact-game")===row;
        const touchTargets=[".gear",".game-search",".sport-tabs button",".date-row .navbtn",".date-row .date-label",".schedule-view-toggle button"].map(selector=>document.querySelector(selector).getBoundingClientRect().height);
        // Offline events must expose saved-data warnings even with diagnostics off.
        const offlineDescriptor=Object.getOwnPropertyDescriptor(navigator,"onLine");
        Object.defineProperty(navigator,"onLine",{configurable:true,value:false});
        window.dispatchEvent(new Event("offline"));
        const offlineVisible=visible()&&note.innerText.includes("Offline");
        if(offlineDescriptor)Object.defineProperty(navigator,"onLine",offlineDescriptor);
        else delete navigator.onLine;
        window.dispatchEvent(new Event("online"));
        const onlineHidden=!visible();
        return {normalHidden,developerVisible,developerTop,normalTop,restored,stableRow,offlineVisible,onlineHidden,measurements,touchTargets};
      });
      console.log(`WTG COMPACT INTERFACE MEASUREMENTS: ${viewport.width}px ${JSON.stringify(compactLayout)}`);
      assert.ok(compactLayout.normalHidden,"Saved schedule must occupy no space while Developer Mode is off");
      assert.ok(compactLayout.developerVisible&&compactLayout.developerTop>compactLayout.normalTop&&compactLayout.restored&&compactLayout.stableRow,"Developer toggle must show/hide the timestamp without replacing a game row");
      assert.ok(compactLayout.offlineVisible&&compactLayout.onlineHidden,"Offline warning must remain visible with Developer Mode off");
      if(viewport.width<=700){
        assert.ok(compactLayout.normalTop<=350,`First game should start within 350 CSS pixels, got ${compactLayout.normalTop}`);
        assert.ok(compactLayout.touchTargets.every(height=>height>=40),`Controls must retain 40px touch targets: ${compactLayout.touchTargets}`);
      }
      console.log(`WTG COMPACT INTERFACE PASS: ${viewport.width}px, saved schedule visibility and stable game rows.`);

    } finally {
      await context.close();
    }
  }
}

// Exercise the actual startup queue using controlled network responses.
async function checkStartupRequestQueue() {
  const context=await browser.newContext({viewport:{width:412,height:915},serviceWorkers:"block"});
  const page=await context.newPage();
  const fixtureTime=new Date("2026-12-17T14:00:00Z");
  await page.clock.setFixedTime(fixtureTime);
  const requested=[];
  const teamSearches=[];
  let releaseSlow,markLater;
  const slow=new Promise(resolve=>{releaseSlow=resolve});
  const later=new Promise(resolve=>{markLater=resolve});
  const cors={"access-control-allow-origin":new URL(FRONTEND).origin};
  let timeout;
  try {
    if(process.env.GITHUB_EVENT_NAME==="pull_request"){
      const candidate=readFileSync(new URL("../app.html",import.meta.url),"utf8");
      await context.route(url=>url.origin===new URL(FRONTEND).origin&&url.pathname===new URL("app.html",FRONTEND).pathname,
        route=>route.fulfill({status:200,contentType:"text/html; charset=utf-8",body:candidate}));
    }
    await context.route(url=>url.origin==="https://raw.githubusercontent.com"&&url.pathname.endsWith("/schedule-snapshot.json"),
      route=>route.fulfill({status:404,headers:cors,body:""}));
    await context.route(url=>url.origin===BACKEND&&url.pathname==="/resolve/search-schedule",route=>{
      const query=new URL(route.request().url()).searchParams.get("q");
      teamSearches.push(query);
      const games=["2026-12-20","2026-12-31"].map((day,i)=>({id:"search-pens-"+i,_sportKey:"nhl",sport:"NHL",name:"Penguins vs Rangers",away:"Pittsburgh Penguins",home:"New York Rangers",startTime:day+"T23:00:00Z",status:"Scheduled",network:"ESPN",broadcast:"ESPN",directv:[],streaming:[],sources:[]}));
      return route.fulfill({status:200,contentType:"application/json",headers:cors,body:JSON.stringify({days:14,partial:false,games})});
    });
    await context.route(url=>url.origin===BACKEND&&["/health","/resolve"].includes(url.pathname),async route=>{
      const url=new URL(route.request().url());
      if(url.pathname==="/health"){
        return route.fulfill({status:200,contentType:"application/json",headers:cors,body:JSON.stringify({status:"ok",serverTime:fixtureTime.toISOString()})});
      }
      const sport=url.searchParams.get("sport");
      requested.push(sport);
      if(sport==="rugby")markLater();
      if(sport==="nfl")await slow;
      const date=url.searchParams.get("date"),day=date.replace(/^(\d{4})(\d{2})(\d{2})$/,"$1-$2-$3");
      const games=sport==="nfl"?["Final","Scheduled"].map((status,i)=>({id:"test-nfl-"+i,sport:"NFL",name:"Giants vs Cowboys",away:"Giants",home:"Cowboys",startTime:day+"T23:00:00Z",status,network:"ESPN",broadcast:"ESPN",directv:[],streaming:[],sources:[]})):[];
      const data={status:"ok",sport,date,count:games.length,games};
      return route.fulfill({status:200,contentType:"application/json",headers:cors,body:JSON.stringify(data)});
    });
    await page.goto(`${FRONTEND}?queue=${Date.now()}`,{waitUntil:"domcontentloaded",timeout:60000});
    // Rugby must start even though the first NFL request has not responded.
    await Promise.race([later,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(new Error("Slow core feed blocked later sports")),10000)})]);
    clearTimeout(timeout);
    const pendingTab=await page.locator('button[data-sport="nfl"]').elementHandle();
    assert.equal(await page.locator('button[data-sport="nfl"] .sport-tab-count').textContent(),"–");
    releaseSlow();
    await page.waitForFunction(()=>typeof nextWhatsOnFetch==="number"&&Number.isFinite(nextWhatsOnFetch),null,{timeout:20000});
    assert.equal(await page.locator('button[data-sport="nfl"] .sport-tab-count').textContent(),"2");
    assert.equal(await page.locator('button[data-sport="nba"] .sport-tab-count').textContent(),"0");
    assert.equal(await page.locator('button[data-sport="whats-on"] .sport-tab-count').textContent(),"2");
    assert.equal(await pendingTab.evaluate(el=>el===document.querySelector('button[data-sport="nfl"]')),true,"Feed updates must preserve tab nodes");
    assert.equal(await page.locator("#dateMeta").isVisible(),false,"Redundant header row must not occupy space");
    // Stress the existing display without changing the fixture's schedule or network calls.
    for(const width of [360,412,1440]){
      await page.setViewportSize({width,height:915});
      const result=await page.evaluate(()=>{
        const saved=new Map(dailySportTotals);
        const all=document.querySelector('button[data-sport="whats-on"]');
        const sport=document.querySelector('button[data-sport="nfl"]');
        const zero=document.querySelector('button[data-sport="nba"] .sport-tab-count');
        const read=()=>[all,sport].map(button=>{
          const badge=button.querySelector(".sport-tab-count");
          const tab=button.getBoundingClientRect(),box=badge.getBoundingClientRect();
          return {text:badge.textContent,width:tab.width,height:tab.height,left:tab.left,badgeWidth:box.width,
            fits:badge.scrollWidth<=badge.clientWidth+1&&box.right<=tab.right+1,
            font:parseFloat(getComputedStyle(badge).fontSize),labelFont:parseFloat(getComputedStyle(button).fontSize),
            background:getComputedStyle(badge).backgroundColor};
        });
        const samples=[];
        try{
          for(const n of [0,1,250,1000,9999]){
            dailySportTotals.set("nfl",n);
            // An unknown feed produces the aggregate's trailing +.
            dailySportTotals.delete("nba");
            updateSportTabCounts();samples.push(read());
          }
          dailySportTotals.set("nba",0);updateSportTabCounts();
          return {samples,zeroState:zero.dataset.countState,zeroBackground:getComputedStyle(zero).backgroundColor};
        }finally{
          dailySportTotals.clear();for(const [key,value] of saved)dailySportTotals.set(key,value);
          updateSportTabCounts();
        }
      });
      for(const [i,n] of [0,1,250,1000,9999].entries()){
        const [aggregate,sport]=result.samples[i];
        assert.equal(aggregate.text,n+"+");assert.equal(sport.text,String(n));
        for(const [j,badge] of [aggregate,sport].entries()){
          const baseline=result.samples[0][j];
          assert.ok(badge.fits,"Count fits inside its tab at "+width+"px");
          assert.ok(badge.font>badge.labelFont,"Count is larger than sport label");
          for(const key of ["width","height","left","badgeWidth"])assert.ok(Math.abs(badge[key]-baseline[key])<1,"Badge update shifted "+key+" at "+width+"px");
        }
      }
      assert.equal(result.zeroState,"empty");
      assert.notEqual(result.zeroBackground,result.samples[2][1].background,"Zero has a muted rather than gold badge");
    }
    await page.setViewportSize({width:412,height:915});
    console.log("WTG INLINE COUNT BADGE PASS: 0–9999 and partial totals fit without reflow at 360px, 412px and 1440px.");

    const mlb=page.locator('button[data-sport="mlb"]');
    const mlbNode=await mlb.elementHandle();
    assert.equal(await mlb.isVisible(),true,"Smart Mode is opt-in");
    await page.evaluate(()=>{const input=document.getElementById("smartSeasonSetting");input.checked=true;input.dispatchEvent(new Event("change"))});
    assert.equal(await mlb.isVisible(),false,"Off-season MLB is hidden");
    assert.equal(await page.locator('button[data-sport="wnba"]').isVisible(),false);
    assert.equal(await page.locator('button[data-sport="nfl"]').isVisible(),true);
    assert.equal(await page.locator('button[data-sport="nba"]').isVisible(),true,"In-season zero does not hide NBA");
    assert.ok(requested.includes("mlb"),"Off-season schedules are still checked");
    const beforeHiddenSearch=requested.length;
    await page.locator("#gameSearchInput").fill("WNBA");
    await page.waitForFunction(()=>document.getElementById("globalSearchStatus").textContent==="0 games");
    assert.match(await page.locator("#globalSearchTitle").textContent(),/WNBA/);
    assert.equal(requested.length,beforeHiddenSearch,"Hidden sport search uses its existing confirmed feed");
    assert.equal(teamSearches.length,0,"League search must not call team schedule endpoint");
    await page.locator("#gameSearchInput").fill("");

    await page.evaluate(()=>{recordDailySportCount("20261217",{sportKey:"mlb",error:"timeout",games:[]})});
    assert.equal(await mlb.isVisible(),false,"Failed feed preserves season state");
    await page.evaluate(()=>{recordDailySportCount("20261217",{sportKey:"mlb",games:[{id:"opening",startTime:"2026-12-17T23:00:00Z",status:"Scheduled"}]})});
    assert.equal(await mlb.isVisible(),true,"A discovered game restores the tab");
    await page.evaluate(()=>{recordDailySportCount("20261217",{sportKey:"mlb",games:[]})});
    assert.equal(await mlb.isVisible(),true,"Season stays visible on a day without games");
    assert.equal(await mlbNode.evaluate(el=>el===document.querySelector('button[data-sport="mlb"]')),true);
    await page.evaluate(()=>{const input=document.getElementById("smartSeasonSetting");input.checked=false;input.dispatchEvent(new Event("change"))});
    assert.equal(await page.locator('button[data-sport="wnba"]').isVisible(),true,"Off restores enabled sports");
    console.log("WTG SMART SEASON PASS: season latching, off-season detection, enabled tabs restored, unchanged tab nodes.");

    const before=requested.filter(s=>s==="nba").length;
    await page.evaluate(()=>Promise.all([
      fetchSportGamesForWhatsOn("nba","20261217"),fetchSportGamesForWhatsOn("nba","20261217")
    ]));
    assert.equal(requested.filter(s=>s==="nba").length,before+1,"Duplicate browser fetch was not coalesced");
    assert.ok(requested.includes("nfl")&&requested.includes("rugby"));
    console.log("WTG STARTUP QUEUE PASS: later feeds bypass slow NFL; identical overlapping requests share one network fetch.");
    await page.locator('button[data-sport="nfl"]').click();
    await page.waitForFunction(()=>document.querySelector('button[data-sport="nfl"] .sport-tab-count')?.textContent==="2");
    await page.locator("#nextDay").click();
    await page.waitForFunction(()=>document.querySelector('button[data-sport="nba"] .sport-tab-count')?.textContent==="–"&&document.querySelector('button[data-sport="nfl"] .sport-tab-count')?.textContent==="2");
    assert.equal(await page.locator('button[data-sport="whats-on"] .sport-tab-count').textContent(),"2+");
    console.log("WTG DAILY TAB TOTALS PASS: completed and scheduled games counted; empty feed zero; uncached day starts unknown; header time hidden; tab node stable.");
    // Selected date is the 18th, not the fixture clock's 17th.
    // Seed the cache through the same function the normal daily loader uses.
    await page.evaluate(()=>{
      const date=toApiDate(selectedDate),make=(sport,id,time,status,away,home)=>({id,_sportKey:sport,name:away+" vs "+home,away,home,startTime:"2026-12-18T"+time+":00Z",status,network:"ESPN",broadcast:"ESPN",directv:[],streaming:[],sources:[]});
      recordDailySportCount(date,{sportKey:"nba",games:[make("nba","nba-late","23:00","Scheduled","Boston Celtics","Miami Heat")]});
      recordDailySportCount(date,{sportKey:"ncaab",games:[make("ncaab","college-final","16:00","Final","Duke","Pitt")]});
      recordDailySportCount(date,{sportKey:"ncaaw",games:[make("ncaaw","college-women","21:00","Scheduled","UConn","St Johns")]});
      recordDailySportCount(date,{sportKey:"wnba",games:[]});
      recordDailySportCount(date,{sportKey:"otherbasketball",games:[]});
    });
    const cachedRequests=requested.length;
    const search=page.locator("#gameSearchInput"),results=page.locator(".global-search-result");
    await search.fill("Basketball");
    await page.waitForFunction(()=>document.getElementById("globalSearchStatus").textContent==="3 games");
    assert.match(await page.locator("#globalSearchTitle").textContent(),/Basketball.*Dec 18/i);
    assert.equal(await results.count(),3);
    assert.match(await results.nth(0).textContent(),/Final/);
    assert.match(await results.nth(1).textContent(),/NCAA Women's Basketball/);
    assert.match(await results.nth(2).textContent(),/NBA/);
    await search.fill("NCAAB");
    await page.waitForFunction(()=>document.getElementById("globalSearchStatus").textContent==="1 game");
    assert.match(await results.nth(0).textContent(),/Duke/);
    await search.fill("ncaaw");
    await page.waitForFunction(()=>document.getElementById("globalSearchStatus").textContent==="1 game"&&document.getElementById("globalSearchTitle").textContent.includes("NCAAW"));
    assert.match(await results.nth(0).textContent(),/NCAA Women's Basketball/);
    await search.fill("College Basketball");
    await page.waitForFunction(()=>document.getElementById("globalSearchStatus").textContent==="2 games");
    assert.equal(requested.length,cachedRequests,"Cached daily search must not make additional sport requests");
    assert.equal(teamSearches.length,0,"Sport and league queries never use 14-day team requests");
    await search.fill("MLB");
    await page.waitForFunction(()=>document.getElementById("globalSearchStatus").textContent==="0 games");
    assert.equal(requested.length,cachedRequests+1,"A missing daily feed gets one targeted request");
    assert.equal(requested.at(-1),"mlb");
    await search.fill("Penguins");
    await page.waitForFunction(()=>document.getElementById("globalSearchStatus").textContent.includes("Team schedules up to 14 days"));
    assert.deepEqual(teamSearches,["Penguins"]);
    assert.equal(await results.count(),1,"Team result excludes game outside 14-day window");
    assert.match(await results.nth(0).textContent(),/Dec 20/i);
    await results.nth(0).click();
    assert.equal(await page.locator("#searchGameDialog").isVisible(),true,"Retain match detail dialog");
    console.log("WTG SMART SEARCH PASS: selected-date sport groups, league aliases, cached results, hidden sports, targeted missing feeds, 14-day team results and matchup details.");

  } finally {
    clearTimeout(timeout);
    releaseSlow();
    await context.close();
  }
}

// Validate saved counts while the backend is waking/failing and navigate a cached future date.
async function checkDailyCountRecovery(){
  const context=await browser.newContext({viewport:{width:412,height:915},serviceWorkers:"block"});
  const page=await context.newPage();
  const fixtureTime=new Date("2026-12-17T14:00:00Z"),today="20261217",tomorrow="20261218";
  await page.clock.setFixedTime(fixtureTime);
  await page.addInitScript(()=>localStorage.setItem("wtg-visible-sports-v1",JSON.stringify(["nfl","ncaaf","nba"])));
  const cors={"access-control-allow-origin":new URL(FRONTEND).origin};
  let releaseHealth,releaseFuture,snapshotRequests=0;
  const health=new Promise(resolve=>{releaseHealth=resolve});
  const future=new Promise(resolve=>{releaseFuture=resolve});
  const game=(sport,id,day,status="Scheduled")=>({id,_sportKey:sport,sport:sport.toUpperCase(),name:"Giants vs Cowboys",away:"New York Giants",home:"Dallas Cowboys",startTime:day.replace(/^(\d{4})(\d{2})(\d{2})$/,"$1-$2-$3")+"T23:00:00Z",status,network:"ESPN",broadcast:"ESPN",directv:[],streaming:[],sources:[]});
  const saved={updatedAt:"2026-12-17T13:00:00Z",days:{
    [today]:{nfl:[game("nfl","saved-nfl",today)],ncaaf:[game("ncaaf","saved-college",today)]},
    [tomorrow]:{nfl:[game("nfl","future1",tomorrow),game("nfl","future2",tomorrow)],ncaaf:[]}
  }};
  const tab=sport=>page.locator('button[data-sport="'+sport+'"] .sport-tab-count');
  const count=async(sport,value)=>page.waitForFunction(({sport,value})=>document.querySelector('button[data-sport="'+sport+'"] .sport-tab-count')?.textContent===value,{sport,value},{timeout:15000});
  try{
    if(process.env.GITHUB_EVENT_NAME==="pull_request"){
      const candidate=readFileSync(new URL("../app.html",import.meta.url),"utf8");
      await context.route(url=>url.origin===new URL(FRONTEND).origin&&url.pathname===new URL("app.html",FRONTEND).pathname,
        route=>route.fulfill({status:200,contentType:"text/html; charset=utf-8",body:candidate}));
    }
    await context.route(url=>url.origin==="https://raw.githubusercontent.com"&&url.pathname.endsWith("/schedule-snapshot.json"),route=>{
      snapshotRequests++;
      return route.fulfill({status:200,contentType:"application/json",headers:cors,body:JSON.stringify(saved)});
    });
    await context.route(url=>url.origin===BACKEND&&["/health","/resolve"].includes(url.pathname),async route=>{
      const url=new URL(route.request().url());
      if(url.pathname==="/health"){await health;return route.fulfill({status:200,contentType:"application/json",headers:cors,body:JSON.stringify({status:"ok",serverTime:fixtureTime.toISOString()})})}
      const sport=url.searchParams.get("sport"),date=url.searchParams.get("date");
      if(sport==="ncaaf")return route.fulfill({status:429,headers:cors,body:"temporarily unavailable"});
      if(sport==="nfl"&&date===tomorrow)await future;
      const games=sport==="nfl"&&date===tomorrow?[game("nfl","future1",date),game("nfl","future2",date),game("nfl","future3",date)]:[];
      return route.fulfill({status:200,contentType:"application/json",headers:cors,body:JSON.stringify({status:"ok",sport,date,count:games.length,games})});
    });
    await page.goto(`${FRONTEND}?countRecovery=${Date.now()}`,{waitUntil:"domcontentloaded",timeout:60000});
    await count("whats-on","2+");
    assert.equal(await tab("nfl").textContent(),"1");
    assert.equal(await tab("ncaaf").textContent(),"1");
    assert.equal(await tab("nba").textContent(),"–");
    assert.equal(await tab("nfl").getAttribute("data-count-freshness"),"saved");
    assert.ok(await page.locator("#gamesList .compact-game").count()>0,"Saved cards should be visible while health is pending");
    releaseHealth();
    await count("nfl","0");
    await count("nba","0");
    await page.waitForFunction(()=>document.querySelector('button[data-sport="ncaaf"] .sport-tab-count')?.dataset.countFreshness==="last-known");
    assert.equal(await tab("ncaaf").textContent(),"1","A failed request must not erase the saved count");
    assert.equal(await tab("whats-on").textContent(),"1");
    await page.locator('button[data-sport="nfl"]').click();
    await count("nfl","0");
    await page.locator("#nextDay").click();
    await count("nfl","2");
    assert.equal(await tab("ncaaf").textContent(),"0");
    assert.equal(await tab("nba").textContent(),"–");
    assert.equal(await tab("whats-on").textContent(),"2+");
    releaseFuture();
    await count("nfl","3");
    assert.equal(await tab("nfl").getAttribute("data-count-freshness"),"live");
    await page.locator("#prevDay").click();
    await count("nfl","0");
    assert.equal(await tab("ncaaf").textContent(),"1");
    assert.equal(await tab("nba").textContent(),"0");
    assert.equal(snapshotRequests,1,"Future date count recovery must reuse the downloaded snapshot");
    console.log("WTG COUNT RECOVERY PASS: saved cards and badges before health, failure retention, live zero, future date cache, live replacement, and date return without another snapshot request.");
  }finally{
    releaseHealth();releaseFuture();await context.close();
  }
}

const stream = { source: "Paramount+", service: "Paramount+", type: "streaming" };
const fixture = {
  status: "ok", sport: "rugby", date: TEST_DATE, count: 1,
  games: [{
    id: "wtg-test-only-japan-usa", sport: "Rugby", league: "Pacific Nations Cup",
    name: "Japan vs USA", away: "Japan", home: "United States of America",
    startTime: "2026-09-12T10:05:00Z", status: "Scheduled",
    network: "Paramount+", broadcast: "Paramount+",
    sources: [stream], streaming: [stream], directv: [], providerChannels: []
  }]
};

try {
  // Run the deterministic provider assertion separately from the live-data assertion.
  await checkBrowser(fixture);
  await checkScheduleReconciliation();
  await checkStartupRequestQueue();
  await checkDailyCountRecovery();
  // Keep the production endpoint assertion mandatory, after deterministic contracts.
  await checkBrowser();
} catch (error) {
  console.error("WTG BROWSER VALIDATION FAILED:", error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
