import express from "express";
import { resolveGame } from "../logic/resolver.js";

const router = express.Router();

// ESPN's wrestling catalog is less uniform than its major-sport scoreboards.
// Keep candidates isolated so a missing feed cannot suppress the other gender.
const FEEDS = [
  { sport: "wrestling", league: "college-wrestling", label: "NCAA Men's Wrestling", gender: "men" },
  { sport: "wrestling", league: "ncaa-wrestling", label: "NCAA Men's Wrestling", gender: "men" },
  { sport: "wrestling", league: "womens-college-wrestling", label: "NCAA Women's Wrestling", gender: "women" }
];

function normalizeDate(value) {
  const text = String(value || "").replace(/[^0-9]/g, "");
  if (/^\d{8}$/.test(text)) return text;
  const now = new Date();
  return `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}${String(now.getUTCDate()).padStart(2, "0")}`;
}

function unique(values) {
  return [...new Set(values.map((value) => String(value || "").trim()).filter(Boolean))];
}

function sourceNames(items = []) {
  return items.flatMap((item) => [
    ...(item?.names ?? []), item?.name, item?.shortName, item?.displayName, item?.callLetters,
    item?.media?.name, item?.media?.shortName, item?.media?.displayName, item?.media?.callLetters,
    item?.network?.name, item?.network?.shortName, item?.network?.displayName, item?.network?.callLetters
  ]);
}

function broadcastNames(competition, event) {
  return unique([
    ...sourceNames(competition?.broadcasts),
    ...sourceNames(competition?.geoBroadcasts),
    ...sourceNames(event?.broadcasts),
    ...sourceNames(event?.geoBroadcasts),
    event?.network,
    competition?.network
  ]).join(", ");
}

function conferenceTag(competitor) {
  const id = competitor?.team?.conferenceId ?? competitor?.conferenceId ?? null;
  const name = competitor?.team?.conference?.name ?? competitor?.conference?.name ?? competitor?.team?.conferenceName ?? null;
  return { id: id == null ? null : String(id), name: name || null };
}

function competitorName(item, fallback) {
  return item?.team?.displayName ?? item?.team?.shortDisplayName ?? item?.team?.name ?? item?.displayName ?? item?.name ?? fallback;
}

export function normalizeWrestlingEvent(event, feed) {
  const competition = event?.competitions?.[0] ?? null;
  const competitors = competition?.competitors ?? [];
  const home = competitors.find((item) => item?.homeAway === "home") ?? competitors[0] ?? null;
  const away = competitors.find((item) => item?.homeAway === "away") ?? competitors[1] ?? null;
  const homeConference = conferenceTag(home);
  const awayConference = conferenceTag(away);

  return {
    id: event?.id ?? competition?.id ?? null,
    sport: "College Wrestling",
    league: feed.label,
    gender: feed.gender,
    name: event?.name ?? event?.shortName ?? competition?.name ?? null,
    awaySchool: away?.team?.location || away?.team?.shortDisplayName || null,
    awayLogo: away?.team?.logo || away?.team?.logos?.[0]?.href || null,
    awayScore: away?.score ?? null,
    homeSchool: home?.team?.location || home?.team?.shortDisplayName || null,
    homeLogo: home?.team?.logo || home?.team?.logos?.[0]?.href || null,
    homeScore: home?.score ?? null,
    away: competitorName(away, "Away"),
    home: competitorName(home, "Home"),
    awayTeamId: away?.team?.id != null ? String(away.team.id) : null,
    homeTeamId: home?.team?.id != null ? String(home.team.id) : null,
    startTime: event?.date ?? competition?.date ?? null,
    status: event?.status?.type?.description ?? competition?.status?.type?.description ?? null,
    network: broadcastNames(competition, event),
    venue: competition?.venue?.fullName ?? event?.venue?.fullName ?? null,
    division: event?.division ?? competition?.division ?? "NCAA",
    conferences: { away: awayConference, home: homeConference },
    conferenceIds: unique([awayConference.id, homeConference.id]),
    awayRank: away?.curatedRank?.current ?? away?.rank ?? away?.team?.rank ?? null,
    homeRank: home?.curatedRank?.current ?? home?.rank ?? home?.team?.rank ?? null
  };
}

export function televisedWrestlingGames(games) {
  const seen = new Set();
  return games.filter((game) => {
    if (!String(game?.network || "").trim()) return false;
    const teams = [game.away, game.home].map((value) => String(value || "").toLowerCase()).sort().join("|");
    const key = `${game.gender}|${teams}|${String(game.startTime || "").slice(0, 10)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => new Date(a.startTime || 0) - new Date(b.startTime || 0));
}


/* Verified schedule recovery snapshot. This is deliberately date-scoped, not a
 * claim of complete NCAA coverage. Keep the original source and verification date. */
const VERIFIED_SCHEDULE = [
  ["20261206","American","Morgan State","18:00","men","D1","Morgan State All-Access","Baltimore, MD","https://morganstatebears.com/coverage"],
  ["20261206","LIU","Bloomsburg","18:00","men","D1","","Bloomsburg, PA","https://www.liuathletics.com/sports/wres/schedule/2026-27?grid=true"],
  ["20261206","Presbyterian","Davidson","19:00","men","D1","","Davidson, NC","https://davidsonwildcats.com/sports/wrestling/schedule/text"],
  ["20261206","Penn State","Lehigh","19:00","men","D1","SEN, FloWrestling","Stabler Arena, Bethlehem, PA","https://lehighsports.com/sports/wrestling/schedule"],
  ["20261206","Newberry","Glenville State","18:30","men","D2","","Lander University, SC","https://newberrywolves.com/sports/wrestling/schedule/2026-27?grid=true"],
  ["20261206","Muhlenberg Novice Tournament","Muhlenberg","15:00","women","D3","","Deitrich Field House, Allentown, PA","https://muhlenbergsports.com/sports/womens-wrestling/schedule/2026-27?grid=true"]
];

export function verifiedWrestlingSchedule(date) {
  return VERIFIED_SCHEDULE.filter(row => row[0] === date).map(([day, away, home, utc, gender, division, network, venue, sourceUrl]) => ({
    id: `verified-wrestling-${day}-${gender}-${away.toLowerCase().replace(/[^a-z0-9]+/g,"-")}-${home.toLowerCase().replace(/[^a-z0-9]+/g,"-")}`,
    sport: "College Wrestling", league: `NCAA ${gender === "men" ? "Men's" : "Women's"} Wrestling`,
    gender, division, away, home, name: away.includes("Tournament") ? away : `${away} at ${home}`,
    startTime: `${day.slice(0,4)}-${day.slice(4,6)}-${day.slice(6,8)}T${utc}:00Z`,
    status: "Scheduled", network, venue, sourceUrl, scheduleSource: "official-school-schedule",
    verifiedAt: "2026-12-01", broadcastStatus: network ? "confirmed" : "unconfirmed"
  }));
}

function teamKey(value) {
  return String(value || "").toLowerCase().replace(/^#\d+\s*/, "").replace(/\buniversity\b|\bcollege\b/g,"").replace(/[^a-z0-9]/g,"");
}

export function mergeWrestlingSchedules(live, verified) {
  const merged = new Map();
  for (const game of [...verified, ...live]) {
    if (!game?.startTime || !Number.isFinite(Date.parse(game.startTime))) continue;
    const teams = [teamKey(game.away), teamKey(game.home)].sort().join("|");
    const key = `${game.gender}|${teams}|${game.startTime.slice(0,10)}`;
    const previous = merged.get(key);
    if (!previous) { merged.set(key, game); continue; }
    const network = unique([...(previous.network || "").split(","), ...(game.network || "").split(",")]).join(", ");
    merged.set(key, { ...previous, ...game, network,
      division: game.division && game.division !== "NCAA" ? game.division : previous.division || game.division,
      sourceUrl: game.sourceUrl || previous.sourceUrl,
      broadcastStatus: network ? "confirmed" : "unconfirmed"
    });
  }
  return [...merged.values()].sort((a,b) => Date.parse(a.startTime)-Date.parse(b.startTime));
}

function resolveWrestlingGame(game, providerKey) {
  const resolved = resolveGame(game, providerKey);
  const known = new Map([["flowrestling","FloWrestling"],["flocollege","FloCollege"],["morgan state all-access","Morgan State All-Access"]]);
  resolved.sources = resolved.sources.map(source => {
    const service = known.get(String(source.source || "").toLowerCase());
    return service ? {...source, service, type:"streaming", directvChannel:null, note:"Streaming availability may require a subscription"} : source;
  });
  resolved.streaming = resolved.sources.filter(source => source.type === "streaming" || source.streaming === true);
  return {...resolved, broadcastStatus: game.network ? "confirmed" : "unconfirmed"};
}

async function fetchFeed(feed, date) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const url = `https://site.api.espn.com/apis/site/v2/sports/${feed.sport}/${feed.league}/scoreboard?dates=${date}&limit=500`;
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { accept: "application/json", "user-agent": "WTG/college-wrestling-1.0" }
    });
    if (!response.ok) throw new Error(`${feed.league} HTTP ${response.status}`);
    return response.json();
  } finally {
    clearTimeout(timer);
  }
}

router.get("/", async (req, res, next) => {
  if (String(req.query.sport || "").toLowerCase().trim() !== "wrestling") return next();

  const date = normalizeDate(req.query.date);
  const providerKey = String(req.query.provider || "directv").toLowerCase().trim();
  const results = await Promise.allSettled(FEEDS.map(async (feed) => {
    const data = await fetchFeed(feed, date);
    if (!Array.isArray(data?.events)) throw new Error(`${feed.league} invalid events response`);
    return data.events.map((event) => normalizeWrestlingEvent(event, feed));
  }));
  const failedFeeds = results.map((result, index) => result.status === "rejected" ? FEEDS[index].league : null).filter(Boolean);
  const normalized = results.filter((result) => result.status === "fulfilled").flatMap((result) => result.value);
  const verified = verifiedWrestlingSchedule(date);
  const games = mergeWrestlingSchedules(normalized, verified).map((game) => resolveWrestlingGame(game, providerKey));
  // ESPN's catalog is not a comprehensive wrestling schedule. Empty results
  // cannot establish that no events exist, even if an upstream request was 200.
  const coverage = verified.length ? "verified-snapshot-plus-espn" : "espn-only";
  if (!games.length) return res.status(503).json({
    status: "unavailable", sport: "wrestling", date, count: 0, games: [],
    failedFeeds, coverage, warning: "College wrestling schedule could not be verified; zero events is not confirmed.",
    sourceUrl: "https://www.flowrestling.org/college/schedule"
  });

  return res.json({
    status: "ok",
    sport: "wrestling",
    code: "college-wrestling-schedule-v2",
    coverage,
    verifiedCount: verified.length,
    warning: "Partial coverage: ESPN and date-scoped verified school schedules; additional events may exist.",
    date,
    provider: providerKey,
    scope: "scheduled-including-unconfirmed-broadcast",
    count: games.length,
    feeds: FEEDS.map(({ league, label, gender }) => ({ league, label, gender })),
    failedFeeds,
    sourceUrl: "https://www.espn.com/watch/catalog/30f2f3fd-cdcd-30ef-8c0f-063ac28d5661/ncaa-wrestling",
    games
  });
});

export default router;
