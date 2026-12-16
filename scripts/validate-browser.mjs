import { launchVerifiedBrowser } from "./browser-runtime.mjs";
import assert from "node:assert/strict";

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
  await checkBrowser();
} catch (error) {
  console.error("WTG BROWSER VALIDATION FAILED:", error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
