import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import rugbyRouter, { dedupeRugbyGames } from "../src/routes/rugby.js";
import { resolveGame } from "../src/logic/resolver.js";

test("live Rugby data wins over a matching verified fallback", () => {
  const live = {
    id: "espn-1",
    away: "Japan",
    home: "United States of America",
    startTime: "2026-09-12T10:10:00Z",
    network: "CBS"
  };
  const fallback = {
    id: "fallback-1",
    away: "Japan",
    home: "United States of America",
    startTime: "2026-09-12T10:05:00Z",
    network: "Paramount+",
    verifiedFallback: true
  };

  assert.deepEqual(dedupeRugbyGames([live, fallback]), [live]);
});

test("a missing live matchup is filled by the verified fallback", () => {
  const live = {
    id: "espn-1",
    away: "Fiji",
    home: "Canada",
    startTime: "2026-09-12T07:00:00Z"
  };
  const fallback = {
    id: "fallback-2",
    away: "South Africa",
    home: "New Zealand",
    startTime: "2026-09-12T21:00:00Z",
    verifiedFallback: true
  };

  assert.deepEqual(dedupeRugbyGames([live, fallback]), [live, fallback]);
});

test("historical fallback resolves Paramount+ when ESPN has no matching event", async (t) => {
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (String(url).startsWith("https://site.api.espn.com/")) {
      return new Response(JSON.stringify({ events: [] }), { status: 200 });
    }
    return realFetch(url, options);
  });
  const app = express();
  app.use("/resolve", rugbyRouter);
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const response = await realFetch(`http://127.0.0.1:${server.address().port}/resolve?sport=rugby&date=20260912&provider=directv`);
    assert.equal(response.status, 200);
    const data = await response.json();
    const game = data.games.find(g => g.id === "wtg-rugby-pnc-japan-usa-20260912");
    assert.ok(game, "Historical fallback missing");
    assert.equal(game.verifiedFallback, true);
    assert.equal(game.broadcast, "Paramount+");
    assert.ok(game.streaming.some(s => s.service === "Paramount+" && s.type === "streaming"));
    assert.equal(data.smoke.paramountPlus, true);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

test("live broadcast metadata remains authoritative, including missing broadcast information", () => {
  const fallback = { away: "Japan", home: "United States of America", startTime: "2026-09-12T10:05:00Z", network: "Paramount+", verifiedFallback: true };
  for (const network of ["CBS", ""]) {
    const live = { ...fallback, network, verifiedFallback: false };
    const [game] = dedupeRugbyGames([live, fallback]).map(g => resolveGame(g, "directv"));
    assert.equal(game.broadcast, network);
    assert.equal(game.streaming.some(s => s.service === "Paramount+"), false);
  }
});
