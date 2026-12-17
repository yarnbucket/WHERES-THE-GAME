import express from "express";

import { resolveGame } from "../logic/resolver.js";
import { lookupDirectvGame } from "../logic/directvGuide.js";
import { createPendingRequestPool } from "../logic/pendingRequests.js";

const router = express.Router();
const pendingSchedules = createPendingRequestPool();

const SPORTS = {
  nfl: { sport: "football", league: "nfl", label: "NFL" },
  ncaaf: { sport: "football", league: "college-football", label: "NCAA Football" },
  otherfootball: {
    sport: "football",
    label: "Other Football",
    leagues: [
      { league: "cfl", label: "CFL" },
      { league: "ufl", label: "UFL" }
    ]
  },
  mlb: { sport: "baseball", league: "mlb", label: "MLB" },
  cbaseball: { sport: "baseball", league: "college-baseball", label: "College Baseball" },
  nhl: { sport: "hockey", league: "nhl", label: "NHL" },
  collegehockey: { sport: "hockey", league: "mens-college-hockey", label: "College Hockey" },
  nba: { sport: "basketball", league: "nba", label: "NBA" },
  ncaab: { sport: "basketball", league: "mens-college-basketball", label: "NCAA Basketball" },
  ncaaw: { sport: "basketball", league: "womens-college-basketball", label: "NCAA Women's Basketball" },
  wnba: { sport: "basketball", league: "wnba", label: "WNBA" },
  racing: {
    sport: "racing",
    label: "Racing",
    leagues: [
      { league: "f1", label: "Formula 1" },
      { league: "nascar-premier", label: "NASCAR Cup" },
      { league: "irl", label: "IndyCar" }
    ]
  },
  golf: {
    sport: "golf",
    label: "Golf",
    leagues: [
      { league: "pga", label: "PGA TOUR" },
      { league: "lpga", label: "LPGA" },
      { league: "liv", label: "LIV Golf" },
      { league: "eur", label: "DP World Tour" }
    ]
  },
  tennis: {
    sport: "tennis",
    label: "Tennis",
    leagues: [
      { league: "atp", label: "ATP" },
      { league: "wta", label: "WTA" }
    ]
  }
};

const NCAA_GROUPS = [
  { id: "80", division: "FBS" },
  { id: "81", division: "FCS" },
  { id: "57", division: "DII" },
  { id: "58", division: "DIII" }
];

const NCAA_DIVISION_PRIORITY = { FBS: 0, FCS: 1, DII: 2, DIII: 3 };

function normalizeDate(value) {
  if (!value) return new Date().toISOString().slice(0, 10).replaceAll("-", "");
  return String(value).replaceAll("-", "").trim();
}

function uniqueNames(values) {
  return [...new Set(values.map((value) => String(value || "").trim()).filter(Boolean))];
}

function broadcastNamesFromList(broadcasts) {
  return uniqueNames((broadcasts ?? []).flatMap((broadcast) => [
    ...(broadcast?.names ?? []),
    broadcast?.name,
    broadcast?.shortName,
    broadcast?.displayName,
    broadcast?.callLetters,
    broadcast?.media?.name,
    broadcast?.media?.shortName,
    broadcast?.media?.displayName,
    broadcast?.media?.callLetters,
    broadcast?.network?.name,
    broadcast?.network?.shortName,
    broadcast?.network?.displayName,
    broadcast?.network?.callLetters
  ]));
}

function getBroadcast(competition) {
  return broadcastNamesFromList(competition?.broadcasts).join(", ");
}

function getGolfEmbeddedBroadcast(event) {
  const competition = event?.competitions?.[0];
  const names = uniqueNames([
    ...broadcastNamesFromList(competition?.broadcasts),
    ...broadcastNamesFromList(event?.broadcasts),
    event?.network,
    competition?.network,
    event?.broadcast,
    competition?.broadcast
  ]);
  return names.join(", ");
}

function golfBroadcastNamesFromObject(value) {
  if (!value || typeof value !== "object") return [];
  return uniqueNames([
    ...(value?.names ?? []),
    value?.name,
    value?.shortName,
    value?.displayName,
    value?.callLetters,
    value?.network,
    value?.media?.name,
    value?.media?.shortName,
    value?.media?.displayName,
    value?.media?.callLetters,
    value?.network?.name,
    value?.network?.shortName,
    value?.network?.displayName,
    value?.network?.callLetters
  ]).filter((name) => !/^(national|regional|international|domestic|english|spanish)$/i.test(name));
}

function normalizeEspnRefUrl(value) {
  const url = String(value || "").trim().replace("sports.core.api.espn.pvt", "sports.core.api.espn.com");
  if (!/^https:\/\/(sports\.core\.api\.espn\.com|site\.api\.espn\.com|site\.web\.api\.espn\.com)\//i.test(url)) return null;
  return url;
}

async function fetchEspnJson(url) {
  const safeUrl = normalizeEspnRefUrl(url);
  if (!safeUrl) return null;
  const response = await fetch(safeUrl, { headers: { accept: "application/json", "user-agent": "WTG/0.1H8k" } });
  if (!response.ok) return null;
  return response.json();
}

async function golfCoreBroadcastNames(data) {
  const items = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
  const names = items.flatMap(golfBroadcastNamesFromObject);

  const resolved = await Promise.allSettled(items.map(async (item) => {
    const itemRef = normalizeEspnRefUrl(item?.$ref);
    const broadcast = itemRef ? await fetchEspnJson(itemRef) : item;
    if (!broadcast) return [];

    const result = golfBroadcastNamesFromObject(broadcast);
    const mediaRef = normalizeEspnRefUrl(broadcast?.media?.$ref);
    if (mediaRef) {
      const media = await fetchEspnJson(mediaRef);
      if (media) result.push(...golfBroadcastNamesFromObject(media));
    }
    const networkRef = normalizeEspnRefUrl(broadcast?.network?.$ref);
    if (networkRef) {
      const network = await fetchEspnJson(networkRef);
      if (network) result.push(...golfBroadcastNamesFromObject(network));
    }
    return result;
  }));

  for (const result of resolved) if (result.status === "fulfilled") names.push(...result.value);
  return uniqueNames(names).filter((name) => !/^(national|regional|international|domestic|english|spanish)$/i.test(name));
}

function golfNetworksFromHtml(html) {
  const text = String(html || "");
  const known = [
    "Golf Channel", "CBS Sports Network", "NBC", "CBS", "ABC", "USA",
    "FS1", "FS2", "TNT", "TBS", "Peacock", "Paramount+"
  ];
  return known.filter((network) => text.toLowerCase().includes(network.toLowerCase()));
}

async function fetchGolfLeaderboardBroadcast(eventId) {
  try {
    const url = `https://www.espn.com/golf/leaderboard/_/tournamentId/${encodeURIComponent(eventId)}`;
    const response = await fetch(url, { headers: { accept: "text/html", "user-agent": "Mozilla/5.0 WTG/0.1H8k" } });
    if (!response.ok) return "";
    const html = await response.text();
    return uniqueNames(golfNetworksFromHtml(html)).join(", ");
  } catch (error) {
    console.error("Golf leaderboard broadcast lookup error:", error);
    return "";
  }
}

async function fetchGolfBroadcast(event, league) {
  const embedded = getGolfEmbeddedBroadcast(event);
  if (embedded) return embedded;

  const eventId = event?.id;
  const competitionId = event?.competitions?.[0]?.id ?? eventId;
  if (!eventId || !competitionId) return "";

  try {
    const summaryUrl = `https://site.api.espn.com/apis/site/v2/sports/golf/${league}/summary?event=${encodeURIComponent(eventId)}`;
    const summaryResponse = await fetch(summaryUrl, { headers: { accept: "application/json", "user-agent": "WTG/0.1H8k" } });
    if (summaryResponse.ok) {
      const summary = await summaryResponse.json();
      const headerCompetition = summary?.header?.competitions?.[0];
      const summaryNames = uniqueNames([
        ...broadcastNamesFromList(headerCompetition?.broadcasts),
        ...broadcastNamesFromList(summary?.broadcasts),
        summary?.header?.network,
        headerCompetition?.network
      ]);
      if (summaryNames.length) return summaryNames.join(", ");
    }
  } catch (error) {
    console.error("Golf summary broadcast lookup error:", error);
  }

  try {
    const coreUrl = `https://sports.core.api.espn.com/v2/sports/golf/leagues/${league}/events/${encodeURIComponent(eventId)}/competitions/${encodeURIComponent(competitionId)}/broadcasts?lang=en&region=us&limit=100`;
    const coreResponse = await fetch(coreUrl, { headers: { accept: "application/json", "user-agent": "WTG/0.1H8k" } });
    if (coreResponse.ok) {
      const core = await coreResponse.json();
      const names = await golfCoreBroadcastNames(core);
      if (names.length) return names.join(", ");
    }
  } catch (error) {
    console.error("Golf core broadcast lookup error:", error);
  }

  return fetchGolfLeaderboardBroadcast(eventId);
}

function getConferenceTag(competitor) {
  const id = competitor?.team?.conferenceId ?? competitor?.conferenceId ?? null;
  const name = competitor?.team?.conference?.name ?? competitor?.conference?.name ?? competitor?.team?.conferenceName ?? null;
  return { id: id == null ? null : String(id), name: name || null };
}

function normalizeEvent(event, sportLabel, metadata = {}) {
  const competition = event?.competitions?.[0];
  const competitors = competition?.competitors ?? [];
  const homeTeam = competitors.find((team) => team.homeAway === "home");
  const awayTeam = competitors.find((team) => team.homeAway === "away");
  const homeConference = getConferenceTag(homeTeam);
  const awayConference = getConferenceTag(awayTeam);
  const conferenceIds = [awayConference.id, homeConference.id].filter(Boolean);

  return {
    id: event?.id ?? null,
    sport: sportLabel,
    league: metadata.league ?? null,
    name: event?.name ?? null,
    awaySchool: awayTeam?.team?.location || awayTeam?.team?.shortDisplayName || null,
    awayLogo: awayTeam?.team?.logo || awayTeam?.team?.logos?.[0]?.href || null,
    awayNickname: awayTeam?.team?.name || awayTeam?.team?.abbreviation || null,
    awayScore: awayTeam?.score ?? null,
    homeSchool: homeTeam?.team?.location || homeTeam?.team?.shortDisplayName || null,
    homeLogo: homeTeam?.team?.logo || homeTeam?.team?.logos?.[0]?.href || null,
    homeNickname: homeTeam?.team?.name || homeTeam?.team?.abbreviation || null,
    homeScore: homeTeam?.score ?? null,
    away: awayTeam?.team?.displayName ?? "Away",
    home: homeTeam?.team?.displayName ?? "Home",
    awayTeamId: awayTeam?.team?.id != null ? String(awayTeam.team.id) : null,
    homeTeamId: homeTeam?.team?.id != null ? String(homeTeam.team.id) : null,
    startTime: event?.date ?? null,
    status: event?.status?.type?.description ?? competition?.status?.type?.description ?? null,
    state: event?.status?.type?.state ?? competition?.status?.type?.state ?? null,
    completed: event?.status?.type?.completed ?? competition?.status?.type?.completed ?? null,
    network: getBroadcast(competition),
    venue: competition?.venue?.fullName ?? null,
    division: metadata.division ?? null,
    conferences: { away: awayConference, home: homeConference },
    conferenceIds: [...new Set(conferenceIds)],
    awayRank: awayTeam?.curatedRank?.current ?? awayTeam?.rank ?? awayTeam?.team?.rank ?? null,
    homeRank: homeTeam?.curatedRank?.current ?? homeTeam?.rank ?? homeTeam?.team?.rank ?? null
  };
}

function normalizeSingleEvent(event, sportLabel, leagueLabel, fallbackName, networkOverride = null) {
  const competition = event?.competitions?.[0];
  const eventName = event?.name ?? competition?.name ?? fallbackName;
  return {
    id: event?.id ?? null,
    sport: sportLabel,
    league: leagueLabel,
    name: eventName,
    away: leagueLabel,
    home: eventName,
    awayTeamId: null,
    homeTeamId: null,
    startTime: event?.date ?? competition?.date ?? null,
    status: event?.status?.type?.description ?? competition?.status?.type?.description ?? null,
    state: event?.status?.type?.state ?? competition?.status?.type?.state ?? null,
    completed: event?.status?.type?.completed ?? competition?.status?.type?.completed ?? null,
    network: networkOverride ?? getBroadcast(competition),
    venue: competition?.venue?.fullName ?? event?.venue?.fullName ?? null,
    division: null,
    conferences: { away: { id: null, name: null }, home: { id: null, name: null } },
    conferenceIds: [],
    awayRank: null,
    homeRank: null
  };
}

function normalizeRacingEvent(event, leagueLabel) {
  return normalizeSingleEvent(event, "Racing", leagueLabel, "Race");
}

async function normalizeGolfEvent(event, leagueLabel, leagueSlug) {
  const network = await fetchGolfBroadcast(event, leagueSlug);
  return normalizeSingleEvent(event, "Golf", leagueLabel, "Golf Tournament", network || null);
}

async function fetchScoreboard(config, date, groupId = null) {
  let url = `https://site.api.espn.com/apis/site/v2/sports/${config.sport}/${config.league}/scoreboard?dates=${date}`;
  if (groupId) url += `&groups=${groupId}&limit=500`;
  const response = await fetch(url, { headers: { accept: "application/json", "user-agent": "WTG/0.1H8n" } });
  if (!response.ok) throw new Error(`ESPN request failed: ${response.status}`);
  return response.json();
}

function mlbDate(value) {
  const compact = normalizeDate(value);
  return `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}`;
}

async function fetchMlbSchedule(date) {
  const url = `https://statsapi.mlb.com/api/v1/schedule?sportId=1&date=${encodeURIComponent(mlbDate(date))}&hydrate=broadcasts(all)`;
  const response = await fetch(url, { headers: { accept: "application/json", "user-agent": "WTG/0.1H9f" } });
  if (!response.ok) throw new Error(`MLB schedule request failed: ${response.status}`);
  return response.json();
}

function mlbMatchupKey(away, home) {
  return `${normalizeRankTeamName(away)}|${normalizeRankTeamName(home)}`;
}

function enrichMlbGames(games, schedule) {
  const official = new Map();
  for (const date of schedule?.dates ?? []) {
    for (const game of date?.games ?? []) {
      const broadcasts = uniqueNames((game?.broadcasts ?? [])
        .filter((item) => item?.type === "TV" && (!item?.language || item.language === "en"))
        .map((item) => String(item?.name || "").replace(/, presented by .*/i, "").trim()));
      official.set(mlbMatchupKey(game?.teams?.away?.team?.name, game?.teams?.home?.team?.name), {
        status: game?.status?.detailedState ?? game?.status?.abstractGameState ?? null,
        state: ({Preview:"pre",Live:"in",Final:"post"})[game?.status?.abstractGameState] ?? null,
        broadcasts
      });
    }
  }
  return games.map((game) => {
    const match = official.get(mlbMatchupKey(game.away, game.home));
    if (!match) return game;
    const supplementalStreaming = String(game.network || "").split(",")
      .map((name) => name.trim())
      .filter((name) => /^(MLB\.TV|ESPN Unlmtd)$/i.test(name));
    return {
      ...game,
      status: match.status ?? game.status,
      state: match.state ?? game.state,
      completed: match.state ? match.state==="post" : game.completed,
      network: uniqueNames([...(match.broadcasts ?? []), ...supplementalStreaming]).join(", ")
    };
  });
}

async function fetchCollegeFootballRankings(date) {
  const seasonMatch = String(date || "").match(/^(\d{4})/);
  const season = seasonMatch ? seasonMatch[1] : String(new Date().getUTCFullYear());
  const url = `https://site.api.espn.com/apis/site/v2/sports/football/college-football/rankings?season=${encodeURIComponent(season)}`;
  const response = await fetch(url, { headers: { accept: "application/json", "user-agent": "WTG/0.1H8i" } });
  if (!response.ok) throw new Error(`ESPN rankings request failed: ${response.status}`);
  return response.json();
}

function normalizeRankTeamName(value) {
  return String(value || "").toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, " ").trim();
}

function getApTop25Map(data) {
  const rankings = Array.isArray(data?.rankings) ? data.rankings : [];
  const apPoll = rankings.find((poll) => {
    const text = String(poll?.name || poll?.shortName || poll?.headline || poll?.type || "").toLowerCase();
    return text.includes("ap top 25") || text.includes("associated press") || /^ap\b/.test(text);
  });
  const byId = new Map();
  const byName = new Map();
  for (const item of apPoll?.ranks ?? []) {
    const rank = Number(item?.current ?? item?.rank ?? item?.currentRank ?? item?.ranking);
    if (!Number.isFinite(rank) || rank < 1 || rank > 25) continue;
    const team = item?.team ?? {};
    const id = team?.id != null ? String(team.id) : item?.teamId != null ? String(item.teamId) : null;
    if (id) byId.set(id, rank);
    for (const name of [team?.displayName, team?.shortDisplayName, team?.name, team?.location, team?.abbreviation, item?.teamName, item?.name]) {
      const normalized = normalizeRankTeamName(name);
      if (normalized) byName.set(normalized, rank);
    }
  }
  return {
    byId, byName,
    pollName: apPoll?.name || apPoll?.shortName || "AP Top 25",
    rankedTeamCount: byId.size || byName.size,
    week: data?.latestWeek?.number ?? data?.week?.number ?? apPoll?.week ?? null,
    season: data?.latestSeason?.year ?? data?.season?.year ?? null,
    healthy: Boolean(apPoll && (byId.size || byName.size))
  };
}

function rankForGameTeam(game, side, rankMap) {
  const id = game?.[`${side}TeamId`];
  if (id != null && rankMap.byId.has(String(id))) return rankMap.byId.get(String(id));
  const exact = normalizeRankTeamName(game?.[side]);
  if (exact && rankMap.byName.has(exact)) return rankMap.byName.get(exact);
  if (exact.length >= 5) {
    for (const [name, rank] of rankMap.byName.entries()) {
      if (name.length >= 5 && (exact === name || exact.includes(name) || name.includes(exact))) return rank;
    }
  }
  return null;
}

function applyCollegeFootballRankings(games, rankMap) {
  return games.map((game) => ({
    ...game,
    awayRank: rankForGameTeam(game, "away", rankMap) ?? game?.awayRank ?? null,
    homeRank: rankForGameTeam(game, "home", rankMap) ?? game?.homeRank ?? null,
    rankingPoll: rankMap.pollName,
    rankingWeek: rankMap.week,
    rankingSeason: rankMap.season,
    rankingHealthy: rankMap.healthy
  }));
}

function dedupeGames(games) {
  const unique = new Map();
  for (const game of games) {
    const key = game.id ?? `${game.away}|${game.home}|${game.startTime}`;
    if (!unique.has(key)) { unique.set(key, game); continue; }
    const existing = unique.get(key);
    const existingPriority = NCAA_DIVISION_PRIORITY[existing?.division] ?? 99;
    const incomingPriority = NCAA_DIVISION_PRIORITY[game?.division] ?? 99;
    if (incomingPriority < existingPriority) unique.set(key, game);
  }
  return [...unique.values()].sort((a, b) => new Date(a.startTime ?? 0).getTime() - new Date(b.startTime ?? 0).getTime());
}

// Published 2027 main-event broadcasts. Times are Eastern.
// https://www.nbcsports.com/pressbox/press-releases/nbc-sports-and-the-smx-league-announce-2027-smx-world-championshiptm-media-schedule
const SMX_SCHEDULE = [
  ["0109","19:00","Anaheim 1","AMA Supercross","Peacock, NBCSN","Angel Stadium"],
  ["0110","12:30","Anaheim 1","AMA Supercross","NBC","Angel Stadium",true],
  ["0116","19:00","San Diego","AMA Supercross","Peacock, NBCSN","Snapdragon Stadium"],
  ["0117","16:00","San Diego","AMA Supercross","NBC","Snapdragon Stadium",true],
  ["0123","19:00","Anaheim 2","AMA Supercross","Peacock","Angel Stadium"],
  ["0130","19:00","San Antonio","AMA Supercross","Peacock","Alamodome"],
  ["0206","19:00","Tampa","AMA Supercross","Peacock, NBCSN","Raymond James Stadium"],
  ["0213","19:00","Glendale","AMA Supercross","Peacock, NBCSN","State Farm Stadium"],
  ["0220","19:00","Detroit","AMA Supercross","Peacock, NBCSN","Ford Field"],
  ["0221","12:00","Detroit","AMA Supercross","NBC","Ford Field",true],
  ["0227","19:00","Arlington","AMA Supercross","Peacock","AT&T Stadium"],
  ["0228","14:00","Arlington","AMA Supercross","NBC","AT&T Stadium",true],
  ["0306","19:00","Daytona","AMA Supercross","Peacock","Daytona International Speedway"],
  ["0313","19:00","Indianapolis","AMA Supercross","Peacock, NBCSN","Lucas Oil Stadium"],
  ["0320","19:00","Seattle","AMA Supercross","Peacock, NBCSN","Lumen Field"],
  ["0403","19:00","Foxborough","AMA Supercross","Peacock, NBCSN","Gillette Stadium"],
  ["0410","15:00","Baltimore","AMA Supercross","NBC, Peacock","M&T Bank Stadium"],
  ["0417","19:00","East Rutherford","AMA Supercross","NBC, Peacock","MetLife Stadium"],
  ["0418","14:00","East Rutherford","AMA Supercross","NBC","MetLife Stadium",true],
  ["0424","19:00","Pittsburgh","AMA Supercross","Peacock, NBCSN","Acrisure Stadium"],
  ["0425","12:00","Pittsburgh","AMA Supercross","NBC","Acrisure Stadium",true],
  ["0508","19:00","Denver","AMA Supercross","Peacock, NBCSN","Empower Field at Mile High"],
  ["0509","15:00","Denver","AMA Supercross","NBC","Empower Field at Mile High",true],
  ["0515","19:00","Salt Lake City","AMA Supercross","Peacock, NBCSN","Rice-Eccles Stadium"],
  ["0516","15:00","Salt Lake City","AMA Supercross","NBC","Rice-Eccles Stadium",true],
  ["0529","14:00","Pala","Pro Motocross","NBC, Peacock","Pala Raceway"],
  ["0529","16:00","Pala (continued)","Pro Motocross","Peacock","Pala Raceway"],
  ["0605","16:00","Hangtown","Pro Motocross","Peacock"],
  ["0612","15:00","Thunder Valley","Pro Motocross","Peacock"],
  ["0619","13:00","High Point","Pro Motocross","Peacock"],
  ["0703","13:00","RedBud","Pro Motocross","Peacock"],
  ["0704","13:00","RedBud","Pro Motocross","NBC",null,true],
  ["0710","13:00","Southwick","Pro Motocross","Peacock"],
  ["0717","14:00","Spring Creek","Pro Motocross","Peacock"],
  ["0724","16:00","Washougal","Pro Motocross","Peacock"],
  ["0814","13:00","Unadilla","Pro Motocross","NBC, Peacock"],
  ["0814","15:00","Unadilla (continued)","Pro Motocross","Peacock"],
  ["0821","13:00","Budds Creek","Pro Motocross","Peacock"],
  ["0828","13:00","Ironman","Pro Motocross","Peacock"],
  ["0911",null,"Playoff 1","SMX Playoffs","Peacock"],
  ["0918",null,"Playoff 2","SMX Playoffs","Peacock"],
  ["0925",null,"World Final","SMX Playoffs","Peacock"],
  // WMX publishes race weekends before individual start times.
  // https://racewmx.com/2026/11/04/2027-schedule-revealed-for-womens-motocross-championship-powered-by-synchrony-wmx
  ["0528",null,"Pala · May 28–29","Women’s Motocross","Peacock"],
  ["0604",null,"Hangtown · June 4–5","Women’s Motocross","Peacock"],
  ["0611",null,"Thunder Valley · June 11–12","Women’s Motocross","Peacock"],
  ["0813",null,"Unadilla · Aug 13–14","Women’s Motocross","Peacock"],
  ["0820",null,"Budds Creek · Aug 20–21","Women’s Motocross","Peacock"],
  ["0827",null,"Ironman · Aug 27–28","Women’s Motocross","Peacock"],
  ["0925",null,"WMX Invitational","Women’s Motocross","Peacock"]
];

function smxRacingEvents(date) {
  if (!date.startsWith("2027")) return [];
  const day = date.slice(4);
  return SMX_SCHEDULE.flatMap(([raceDay, time, event, series, network, venue, encore]) => {
    if (raceDay !== day) return [];
    const offset = day < "0314" ? "-05:00" : "-04:00";
    const startTime = time ? `2027-${day.slice(0,2)}-${day.slice(2)}T${time}:00${offset}` : null;
    const name = `${event}${encore ? " · Encore" : ""}`;
    return [{
      id: `smx-${date}-${series.toLowerCase().replace(/[^a-z]+/g, "-")}-${time || "tbd"}`,
      sport: "Racing", league: series, series, name, venue: venue || null,
      network, startTime, status: "Scheduled", racingSeries: "smx"
    }];
  });
}

// https://www.greenflagtv.com/arenacross/gt-arenacross-lebanon-mo/
// https://www.floracing.com/articles/16413884-how-to-watch-2027-tulsa-shootout
// https://www.fiaformulae.com/en/calendar
// https://press.disneyplus.com/news/disney-plus-formula-e
const ADDITIONAL_RACING_EVENTS = {
  "20261211": ["20:00", "GT Arenacross · Lebanon", "AMA Arenacross", "YouTube", "Cowan Civic Center", "arenacross"],
  "20261212": ["19:00", "GT Arenacross · Lebanon", "AMA Arenacross", "YouTube", "Cowan Civic Center", "arenacross"],
  "20261227": ["17:00", "SMX Season Preview", "SuperMotocross", "NBC, Peacock", null, "smx"],
  "20261229": ["10:00", "Tulsa Shootout", "Micro Sprints", "FloRacing", "Tulsa Expo Raceway", "micro-sprints"],
  "20261230": ["10:00", "Tulsa Shootout", "Micro Sprints", "FloRacing", "Tulsa Expo Raceway", "micro-sprints"],
  "20261231": ["10:00", "Tulsa Shootout", "Micro Sprints", "FloRacing", "Tulsa Expo Raceway", "micro-sprints"],
  "20270101": ["10:00", "Tulsa Shootout", "Micro Sprints", "FloRacing", "Tulsa Expo Raceway", "micro-sprints"],
  "20270102": ["10:00", "Tulsa Shootout · Championship Day", "Micro Sprints", "FloRacing", "Tulsa Expo Raceway", "micro-sprints"],
  "20270416": [null, "Jeddah E-Prix · Round 6", "Formula E", "Disney+, ESPN+", "Jeddah Corniche Circuit", "formula-e"],
  "20270417": [null, "Jeddah E-Prix · Round 7", "Formula E", "Disney+, ESPN+", "Jeddah Corniche Circuit", "formula-e"]
};

function additionalRacingEvents(date) {
  if (!Object.hasOwn(ADDITIONAL_RACING_EVENTS, date)) return [];
  const entry = ADDITIONAL_RACING_EVENTS[date];
  const [time, name, series, network, venue, racingSeries] = entry;
  const day = date.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
  return [{
    id: `${racingSeries}-${date}`, sport: "Racing", league: series, series, name, network,
    venue, racingSeries, startTime: time ? `${day}T${time}:00-05:00` : null,
    status: "Scheduled"
  }];
}

// Published race dates and weekends. U.S. broadcast times are pending.
const MOTOCROSS_CALENDARS = [
  // https://www.fim-moto.com/en/news/news-detail/article/provisional-2027-fim-motorcross-world-championship-calendar-announced
  { series: "MXGP / MX2", rounds: [
    ["0228","Almonte, Spain"],
    ["0314","Bariloche, Argentina"],
    ["0328","Montevarchi, Italy"],
    ["0404","Riola Sardo, Italy"],
    ["0418","Spain · Venue TBD"],
    ["0425","Pietramurata, Italy"],
    ["0502","Shanghai, China"],
    ["0523","Portugal · Venue TBD"],
    ["0530","Saint-Jean-d’Angély, France"],
    ["0613","Kegums, Latvia"],
    ["0620","Teutschenthal, Germany"],
    ["0627","Foxhills, Great Britain"],
    ["0725","Loket, Czechia"],
    ["0801","Lommel, Belgium"],
    ["0815","Uddevalla, Sweden"],
    ["0822","Arnhem, Netherlands"],
    ["0905","Afyonkarahisar, Türkiye"],
    ["0912","Ziyang, China"],
    ["0919","Darwin, Australia"],
    ["1003","Combremont-le-Petit, Switzerland"]
  ] },
  // https://www.mxgp.com/node/16852
  { series: "FIM Women’s Motocross", rounds: [
    ["0228","Almonte, Spain"],
    ["0328","Montevarchi, Italy"],
    ["0620","Teutschenthal, Germany"],
    ["0822","Arnhem, Netherlands"],
    ["0905","Afyonkarahisar, Türkiye"],
    ["0919","Darwin, Australia"]
  ] },
  // https://www.fim-moto.com/en/news/news-detail/article/mxgp-of-payerne-historic-swiss-circuit-returns-to-host-the-2027-mxgp-finale
  { series: "FIM Motocross", rounds: [
    ["0718","Junior Motocross World Championship · Pärnu, Estonia"],
    ["1010","Motocross of Nations · Assen, Netherlands"]
  ] },
  // https://www.triplecrownseries.ca/events
  { series: "Canadian Triple Crown", rounds: [
    ["0613","Wild Rose MX · Calgary, AB"],
    ["0620","Prairie Hill MX · Pilot Mound, MB"],
    ["0704","Gopher Dunes · Courtland, ON"],
    ["0711","MX Ste-Julie · Sainte-Julie, QC"],
    ["0718","Sand Del Lee · Ottawa, ON"],
    ["0725","Riverglade MX · Moncton, NB"],
    ["0801","MX Deschambault · Deschambault, QC"],
    ["0815","Walton Raceway · Walton, ON"]
  ] },
  // https://www.acu.org.uk/News/2026/11/2027-FUCHS-Silkolene-ACU-British-Motocross-Championship-unveils-venues-and-a-return-to-Northern-Irel/
  { series: "ACU British Motocross", rounds: [
    ["0321","Hawkstone Park"],
    ["0411","Lyng"],
    ["0502","Mountain Quarter"],
    ["0516","Preston Docks"],
    ["0606","Landrake"],
    ["0711","Blaxhall"],
    ["0808","Warmingham Lane"],
    ["0919","Venue TBD"]
  ] },
  // https://www.mcnews.com.au/moto-wrap-december-8-2026-2/
  { series: "AUSMX", rounds: [
    ["0306","Ride Park · Parwan, VIC","Mar 6–7"],
    ["0320","Bega, NSW","Mar 20–21"],
    ["0403","Wonthaggi, VIC","Apr 3–4"],
    ["0417","Gillman, SA","Apr 17–18"],
    ["0703","Warwick, QLD","Jul 3–4"],
    ["0717","Appin, NSW","Jul 17–18"],
    ["0807","Rockhampton, QLD","Aug 7–8"],
    ["0814","Green Park · Conondale, QLD","Aug 14–15"]
  ] },
  // https://www.kawasaki.com/EN-US/racing/events?series=amateur-motocross
  { series: "AMA Amateur Motocross", rounds: [
    ["0802","Loretta Lynn’s National · Hurricane Mills, TN","Aug 2–7"]
  ] }
];

function motocrossCalendarEvents(date) {
  if (!/^2027\d{4}$/.test(date)) return [];
  const day = date.slice(4);
  return MOTOCROSS_CALENDARS.flatMap(({ series, rounds }, seriesIndex) =>
    rounds.flatMap(([roundDay, location, weekend]) => {
      if (roundDay !== day) return [];
      const name = weekend ? `${location} · ${weekend}` : location;
      return [{
        id: `motocross-calendar-${seriesIndex}-${date}`,
        sport: "Racing", league: series, series, name,
        startTime: null, network: null, status: "Scheduled", racingSeries: "motocross"
      }];
    })
  );
}

async function getBaseGames(sportKey, config, date) {
  if (Array.isArray(config?.leagues)) {
    const results = await Promise.allSettled(
      config.leagues.map(async (leagueConfig) => {
        const data = await fetchScoreboard({ sport: config.sport, league: leagueConfig.league }, date);
        const events = data.events ?? [];
        if (sportKey === "golf") {
          return Promise.all(events.map((event) => normalizeGolfEvent(event, leagueConfig.label, leagueConfig.league)));
        }
        return events.map((event) => {
          if (sportKey === "racing") return normalizeRacingEvent(event, leagueConfig.label);
          return normalizeEvent(event, config.label, { league: leagueConfig.label });
        });
      })
    );
    const games = results.filter((result) => result.status === "fulfilled").flatMap((result) => result.value);
    if (sportKey === "racing") games.push(...smxRacingEvents(date), ...additionalRacingEvents(date), ...motocrossCalendarEvents(date));
    return dedupeGames(games);
  }

  if (sportKey !== "ncaaf") {
    const collegeBasketball = sportKey === "ncaab" || sportKey === "ncaaw";
    const data = await fetchScoreboard(config, date, collegeBasketball ? 50 : null);
    const games = (data.events ?? []).map((event) => normalizeEvent(event, config.label));
    if (sportKey === "nfl" && date === "20261207") {
      for (const game of games) {
        if (!/Cowboys$/i.test(game.away) || !/Seahawks$/i.test(game.home)) continue;
        game.network = uniqueNames([...(game.network || "").split(",").map(source => source.trim()), "ESPN2", "NFL Network"]).join(", ");
      }
    }
    if (sportKey !== "mlb") return games;
    try {
      return enrichMlbGames(games, await fetchMlbSchedule(date));
    } catch (error) {
      console.error("MLB official schedule enrichment error:", error);
      return games;
    }
  }

  const results = await Promise.all(NCAA_GROUPS.map(async (group) => {
    const data = await fetchScoreboard(config, date, group.id);
    return (data.events ?? []).map((event) => normalizeEvent(event, config.label, { division: group.division }));
  }));
  const games = dedupeGames(results.flat());
  try {
    const rankingData = await fetchCollegeFootballRankings(date);
    const rankMap = getApTop25Map(rankingData);
    if (!rankMap.healthy) return games.map((game) => ({ ...game, rankingPoll: rankMap.pollName, rankingWeek: rankMap.week, rankingSeason: rankMap.season, rankingHealthy: false }));
    return applyCollegeFootballRankings(games, rankMap);
  } catch (error) {
    console.error("College football rankings lookup error:", error);
    return games;
  }
}

const PITTSBURGH_NFL_COVERAGE_URL = "https://thesportsmaps.com/tv-markets/pittsburgh.html";
const PITTSBURGH_NFL_STATIONS = {
  CBS: { channel: "2", note: "KDKA (CBS Pittsburgh)" },
  FOX: { channel: "53", note: "WPGH (FOX Pittsburgh)" }
};
const nflDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit"
});
const nflTime = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", hour: "numeric", minute: "2-digit", hour12: true
});
const nflTeam = name => String(name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const nflClock = time => time.toUpperCase().replace(/\s/g, "");

function parsePittsburghNflCoverage(html) {
  const date = html.match(/<tr\b[^>]*class="mk-row-current"[^>]*>[\s\S]*?<a href="\/nfl\/nfl-(\d{2})(\d{2})(\d{4})\.html"/);
  const tiles = html.match(/<section\b[^>]*id="this-week"[^>]*>[\s\S]*?<ul class="mk-tiles">([\s\S]*?)<\/ul>/);
  if (!date || !tiles) return null;
  const games = new Map();
  for (const [tile] of tiles[1].matchAll(/<li\b[^>]*class="mk-tile"[^>]*>[\s\S]*?<\/li>/g)) {
    const time = tile.match(/<span class="mk-time">(\d{1,2}:\d{2} [AP]M) ET<\/span>/)?.[1];
    const station = tile.match(/<span class="schedule-game-network[^"]*">(FOX|CBS)<\/span>/)?.[1];
    const teams = tile.match(/<span class="mk-matchup"><a href="\/nfl\/teams\/[^"]+">([^<]+)<\/a> at <a href="\/nfl\/teams\/[^"]+">([^<]+)<\/a><\/span>/);
    if (!time || !station || !teams) continue;
    games.set(`${station}|${nflClock(time)}|${nflTeam(teams[1])}|${nflTeam(teams[2])}`, PITTSBURGH_NFL_STATIONS[station]);
  }
  const week = Number(html.match(/On Local TV in Pittsburgh: Week (\d+)/)?.[1]);
  return games.size ? { week, date: `${date[3]}-${date[1]}-${date[2]}`, games } : null;
}

function matchPittsburghNflCoverage(coverage, game, station) {
  const start = Date.parse(game.startTime);
  if (!coverage || !Number.isFinite(start) || nflDate.format(start) !== coverage.date) return null;
  return coverage.games.get(`${station}|${nflClock(nflTime.format(start))}|${nflTeam(game.away)}|${nflTeam(game.home)}`) || null;
}

let pittsburghNflCoverageCache;
function fetchPittsburghNflCoverage() {
  if (pittsburghNflCoverageCache?.expires > Date.now()) return pittsburghNflCoverageCache.result;
  const cache = { expires: Date.now() + 5 * 60_000 };
  cache.result = (async () => {
    try {
      const response = await fetch(PITTSBURGH_NFL_COVERAGE_URL, { signal: AbortSignal.timeout(3500) });
      const coverage = response.ok ? parsePittsburghNflCoverage(await response.text()) : null;
      if (coverage) return coverage;
    } catch {
      // Missing coverage must fall back to the guide, never a generic affiliate number.
    }
    cache.expires = Date.now() + 30_000;
    return null;
  })();
  pittsburghNflCoverageCache = cache;
  return cache.result;
}

const advanceNflCoverage = new Map();
function parseAdvanceNflCoverage(html, date) {
  const formattedDate = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC", weekday: "long", month: "long", day: "numeric"
  }).format(new Date(date + "T12:00Z"));
  if (!html.includes(formattedDate) || !html.includes(`(${date.slice(0, 4)})`)) return null;
  const games = new Map();
  for (const [, station, time, listings] of html.matchAll(/<summary>Every market, by game \((FOX|CBS), (\d{1,2}:\d{2} [AP]M) ET\)<\/summary>([\s\S]*?)<\/details>/g)) {
    for (const [, away, home, markets] of listings.matchAll(/<p><b>([^<]+) at ([^<]+)<\/b> \(\d+\): ([^<]+)<\/p>/g)) {
      if (!markets.replace(/\.$/, "").split(",").some(market => market.trim() === "Pittsburgh")) continue;
      games.set(`${station}|${nflClock(time)}|${nflTeam(away)}|${nflTeam(home)}`, PITTSBURGH_NFL_STATIONS[station]);
    }
  }
  return games.size ? { date, games } : null;
}

function fetchAdvanceNflCoverage(current, date) {
  const weeks = (Date.parse(date) - Date.parse(current?.date)) / (7 * 86400_000);
  const week = current?.week + weeks;
  if (weeks !== 1 || !Number.isInteger(week) || week > 18) return null;
  const cached = advanceNflCoverage.get(date);
  if (cached?.expires > Date.now()) return cached.result;
  const cache = { expires: Date.now() + 5 * 60_000 };
  cache.result = (async () => {
    try {
      const response = await fetch(`https://nflcoveragemaps.com/week-${week}/`, { signal: AbortSignal.timeout(3500) });
      const coverage = response.ok ? parseAdvanceNflCoverage(await response.text(), date) : null;
      if (coverage) return coverage;
    } catch {
      // Unpublished or unavailable listings stay unresolved.
    }
    cache.expires = Date.now() + 30_000;
    return null;
  })();
  advanceNflCoverage.clear();
  advanceNflCoverage.set(date, cache);
  return cache.result;
}

const DIRECTV_NFL_GUIDE = "https://sports.directv.com/local_schedule.htm?Submit=View&Zip=15220&sport=40";
const NFL_GUIDE_MONTHS = "January February March April May June July August September October November December".split(" ");

function parseDirectvSundayTicket(html) {
  const games = new Map();
  for (const row of html.split(/<div class="row event[^"]*">/).slice(1)) {
    const field = name => row.match(new RegExp('<span class="' + name + '">([^<]+)</span>'))?.[1]?.trim();
    const teams = field("game")?.split(" at ");
    const year = field("eventYear");
    const month = NFL_GUIDE_MONTHS.indexOf(field("month")) + 1;
    const day = Number(field("day"));
    const time = field("time")?.match(/^(\d{1,2}:\d{2} [ap]m) E[DS]T$/i)?.[1];
    const channel = field("channel")?.match(/^Channel (955[2-9]|956[0-7])(?: HD)?$/i)?.[1];
    if (!channel || !teams || teams.length !== 2 || !/^\d{4}$/.test(year || "") || !month || day < 1 || day > 31 || !time) continue;
    const date = `${year}-${String(month).padStart(2,"0")}-${String(day).padStart(2,"0")}`;
    const key = `${date}|${nflClock(time)}|${nflTeam(teams[0])}|${nflTeam(teams[1])}`;
    if (!games.has(key)) games.set(key, channel);
    else if (games.get(key) !== channel) games.set(key, null);
  }
  return games;
}

let sundayTicketCache;
function fetchDirectvSundayTicket() {
  if (sundayTicketCache?.expires > Date.now()) return sundayTicketCache.result;
  const cache = { expires: Date.now() + 5 * 60_000 };
  cache.result = (async () => {
    try {
      const response = await fetch(DIRECTV_NFL_GUIDE, { signal: AbortSignal.timeout(3500) });
      const games = response.ok ? parseDirectvSundayTicket(await response.text()) : null;
      if (games?.size) return games;
    } catch {
      // Keep unverified listings on the guide fallback.
    }
    cache.expires = Date.now() + 30_000;
    return null;
  })();
  sundayTicketCache = cache;
  return cache.result;
}

async function addDirectvGuideData(game, sportKey) {
  if (sportKey === "nfl") {
    const station = String(game.broadcast || game.network || "").trim().toUpperCase();
    if (station !== "CBS" && station !== "FOX") return game;
    const start = Date.parse(game.startTime);
    if (!Number.isFinite(start)) return game;
    const date = nflDate.format(start);
    const [current, ticket] = await Promise.all([fetchPittsburghNflCoverage(), fetchDirectvSundayTicket()]);
    const coverage = current?.date === date ? current : await fetchAdvanceNflCoverage(current, date);
    const local = matchPittsburghNflCoverage(coverage, game, station);
    const ticketKey = time => `${nflDate.format(time)}|${nflClock(nflTime.format(time))}|${nflTeam(game.away)}|${nflTeam(game.home)}`;
    const exactKey = ticketKey(start);
    // Some guide windows start five minutes before kickoff.
    const earlierChannels = new Set(Array.from({ length: 5 }, (_, i) =>
      ticket?.get(ticketKey(start - (i + 1) * 60_000))
    ).filter(Boolean));
    const ticketChannel = ticket?.has(exactKey)
      ? ticket.get(exactKey)
      : earlierChannels.size === 1 ? [...earlierChannels][0] : null;
    return {
      ...game,
      pittsburghNflCoverageChecked: Boolean(coverage),
      directvSundayTicketChannel: ticketChannel || null,
      pittsburghNflChannel: local ? { ...local, zip: "15220" } : null
    };
  }
  if (sportKey !== "mlb") return game;
  try {
    const directvGuide = await lookupDirectvGame({ sport: "mlb", away: game.away, home: game.home, zip: "15220" });
    return { ...game, directvGuide };
  } catch (error) {
    console.error("DIRECTV game lookup error:", error);
    return { ...game, directvGuide: null };
  }
}

function normalizeSearchValue(value) {
  return String(value || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

async function fetchLeagueTeams(config) {
  if (Array.isArray(config?.leagues)) {
    const results = await Promise.allSettled(config.leagues.map((league) => fetchLeagueTeams({ sport: config.sport, league: league.league })));
    return { sports: results.filter((result) => result.status === "fulfilled").map((result) => result.value) };
  }
  const url = `https://site.api.espn.com/apis/site/v2/sports/${config.sport}/${config.league}/teams?limit=2000`;
  const response = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { accept: "application/json", "user-agent": "WTG/0.1H8n" } });
  if (!response.ok) throw new Error(`ESPN teams request failed: ${response.status}`);
  return response.json();
}

function extractTeams(data) {
  const output = [];
  const walk = (value) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) { value.forEach(walk); return; }
    const team = value?.team;
    if (team && typeof team === "object" && team.id != null && (team.displayName || team.name)) output.push(team);
    for (const child of Object.values(value)) if (child && typeof child === "object") walk(child);
  };
  walk(data);
  const seen = new Set();
  return output.filter((team) => {
    const id = String(team?.id ?? "");
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

const TEAM_SEARCH_NICKNAMES = {
  "pittsburgh penguins": "Pens",
  "montreal canadiens": "Habs",
  "toronto maple leafs": "Leafs",
  "pittsburgh pirates": "Bucs",
  "philadelphia 76ers": "Sixers",
  "pittsburgh panthers": "Pitt",
  "west virginia mountaineers": "WVU"
};

function teamSearchText(team) {
  const alias = TEAM_SEARCH_NICKNAMES[normalizeSearchValue(team?.displayName)];
  return normalizeSearchValue([alias, team?.displayName, team?.shortDisplayName, team?.name, team?.nickname, team?.location, team?.abbreviation].filter(Boolean).join(" "));
}

function teamMatchesNextSearch(team, query) {
  const normalized = normalizeSearchValue(query);
  if (!normalized) return false;
  const haystack = teamSearchText(team);
  return normalized.split(" ").filter(Boolean).every((term) => haystack.includes(term));
}

let teamDirectoryCache={expires:0,teams:[]};
async function getTeamDirectory(){
  if(teamDirectoryCache.expires>Date.now()&&teamDirectoryCache.teams.length)return teamDirectoryCache.teams;
  const results=await Promise.allSettled(Object.entries(SPORTS).flatMap(([sportKey,config])=>{
    const leagues=Array.isArray(config.leagues)?config.leagues:[{league:config.league,label:config.label}];
    return leagues.map(async league=>{
      const data=await fetchLeagueTeams({sport:config.sport,league:league.league});
      return extractTeams(data).map(team=>({
        id:String(team.id),sportKey,league:league.label||config.label,leagueKey:league.league,
        name:team.displayName||team.name,
        abbreviation:team.abbreviation||"",
        searchText:teamSearchText(team),
        logo:team.logos?.[0]?.href||team.logo||"",
        color:String(team.color||"").replace(/^#/,""),
        alternateColor:String(team.alternateColor||"").replace(/^#/,"")
      }));
    });
  }));
  const seen=new Set();
  const teams=results.filter(result=>result.status==="fulfilled").flatMap(result=>result.value).filter(team=>{
    const key=`${team.sportKey}:${team.leagueKey}:${team.id}`;
    if(!team.name||seen.has(key))return false;
    seen.add(key);return true;
  }).sort((a,b)=>a.name.localeCompare(b.name));
  teamDirectoryCache={expires:Date.now()+6*60*60*1000,teams};
  return teams;
}

router.get("/teams",async(req,res)=>{
  const query=String(req.query.q||"").trim();
  if(query.length<2)return res.json({status:"ok",query,count:0,teams:[]});
  try{
    const normalized=normalizeSearchValue(query);
    const teams=(await getTeamDirectory()).filter(team=>{
      const text=normalizeSearchValue(`${team.name} ${team.abbreviation} ${team.league}`);
      return normalized.split(" ").every(term=>text.includes(term));
    }).slice(0,60);
    return res.json({status:"ok",query,count:teams.length,teams});
  }catch(error){
    console.error("Team directory error:",error);
    return res.status(500).json({status:"error",query,count:0,teams:[]});
  }
});

function parseLoveTeamSpecs(value){
  const seen=new Set();
  return String(value||"").split(",").map(part=>{
    const [sportKey,leagueKey,id]=part.split(":").map(piece=>String(piece||"").trim());
    const config=SPORTS[sportKey];
    if(!config||!id)return null;
    const leagues=Array.isArray(config.leagues)?config.leagues:[{league:config.league,label:config.label}];
    const league=leagues.find(item=>item.league===leagueKey)||(!Array.isArray(config.leagues)?leagues[0]:null);
    if(!league)return null;
    const key=`${sportKey}:${league.league}:${id}`;if(seen.has(key))return null;seen.add(key);
    return {sportKey,id,config:{sport:config.sport,league:league.league,label:league.label||config.label}};
  }).filter(Boolean).slice(0,50);
}

router.get("/love-schedule",async(req,res)=>{
  const specs=parseLoveTeamSpecs(req.query.teams),providerKey=String(req.query.provider||"directv").toLowerCase().trim();
  if(!specs.length)return res.json({status:"ok",days:7,count:0,games:[]});
  try{
    const now=Date.now(),end=now+7*24*60*60*1000,years=[new Date(now).getUTCFullYear(),new Date(end).getUTCFullYear(),new Date(end).getUTCFullYear()+1];
    const results=await Promise.allSettled(specs.flatMap(spec=>[...new Set(years)].map(async season=>{
      const data=await fetchTeamSchedule(spec.config,spec.id,season);
      return scheduleEvents(data).map(event=>({event,spec}));
    })));
    const seen=new Set(),games=[];
    for(const item of results.filter(result=>result.status==="fulfilled").flatMap(result=>result.value)){
      const start=Date.parse(item.event?.date||"");if(!Number.isFinite(start)||start<now-4*60*60*1000||start>=end)continue;
      const key=`${item.spec.sportKey}:${item.event.id||item.event.uid||item.event.date}`;if(seen.has(key))continue;seen.add(key);
      let game={...normalizeEvent(item.event,item.spec.config.label,{}),_sportKey:item.spec.sportKey};
      game=resolveGame(game,providerKey);game=await addDirectvGuideData(game,item.spec.sportKey);games.push(game);
    }
    games.sort((a,b)=>Date.parse(a.startTime||"")-Date.parse(b.startTime||""));
    return res.json({status:"ok",days:7,count:games.length,games});
  }catch(error){console.error("LOVE-team weekly schedule error:",error);return res.status(500).json({status:"error",days:7,count:0,games:[]});}
});

async function fetchTeamSchedule(config, teamId, season, signal) {
  const url = `https://site.api.espn.com/apis/site/v2/sports/${config.sport}/${config.league}/teams/${encodeURIComponent(teamId)}/schedule?season=${encodeURIComponent(season)}`;
  const response = await fetch(url, { signal, headers: { accept: "application/json", "user-agent": "WTG/0.1H8n" } });
  if (!response.ok) throw new Error(`ESPN team schedule request failed: ${response.status}`);
  return response.json();
}

function scheduleEvents(data) {
  if (Array.isArray(data?.events)) return data.events;
  if (Array.isArray(data?.schedule)) return data.schedule;
  return [];
}

async function nextGameForTeam(sportKey, config, team, providerKey) {
  if (Array.isArray(config?.leagues)) return null;
  const now = Date.now();
  const thisYear = new Date().getUTCFullYear();
  const results = await Promise.allSettled([thisYear, thisYear + 1].map((season) => fetchTeamSchedule(config, team.id, season)));
  const events = results.filter((result) => result.status === "fulfilled").flatMap((result) => scheduleEvents(result.value));
  const upcoming = events.filter((event) => {
    const when = new Date(event?.date || 0).getTime();
    const status = String(event?.status?.type?.state || event?.status?.type?.name || event?.status?.type?.description || "").toLowerCase();
    return Number.isFinite(when) && when >= now && !status.includes("final") && !status.includes("post");
  }).sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  if (!upcoming.length) return null;
  let game = normalizeEvent(upcoming[0], config.label, {});
  game = { ...game, _sportKey: sportKey, searchTeamId: String(team.id), searchTeamName: team.displayName || team.name || null };
  game = resolveGame(game, providerKey);
  return addDirectvGuideData(game, sportKey);
}

router.get("/search-schedule", async (req, res) => {
  const days = 14;
  const query = normalizeSearchValue(String(req.query.q || "").slice(0, 100));
  if (query.length < 2) return res.json({ status: "ok", days, games: [] });
  try {
    const terms = query.split(" ");
    const matches = (await getTeamDirectory()).filter(team =>
      terms.every(term => team.searchText.split(" ").some(word => word.startsWith(term)))
    );
    const exactWordMatch = team => terms.every(term => team.searchText.split(" ").includes(term));
    matches.sort((a, b) => Number(exactWordMatch(b)) - Number(exactWordMatch(a)));
    const teamLimit = 24;
    const now = Date.now();
    const end = now + days * 86400000;
    // Some leagues identify winter schedules by the year in which their season ends.
    const years = [...new Set([new Date(now).getUTCFullYear(), new Date(end).getUTCFullYear() + 1, new Date(end).getUTCFullYear()])];
    const requests = matches.slice(0, teamLimit).flatMap(team => years.map(season => ({ team, season })));
    const games = new Map();
    const successfulTeams = new Set();
    const teamKey = team => `${team.sportKey}:${team.leagueKey}:${team.id}`;
    for (let offset = 0; offset < requests.length; offset += 12) {
      await Promise.allSettled(requests.slice(offset, offset + 12).map(async ({ team, season }) => {
        const config = { ...SPORTS[team.sportKey], league: team.leagueKey, label: team.league };
        const data = await fetchTeamSchedule(config, team.id, season, AbortSignal.timeout(5000));
        successfulTeams.add(teamKey(team));
        for (const event of scheduleEvents(data)) {
          const start = Date.parse(event.date);
          if (!(start >= now && start < end) || event.status?.type?.completed || event.status?.type?.state === "post") continue;
          const key = `${team.sportKey}:${event.id || event.uid || event.date}`;
          if (games.has(key)) continue;
          const game = { ...normalizeEvent(event, config.label, {}), _sportKey: team.sportKey };
          games.set(key, resolveGame(game, "directv"));
        }
      }));
    }
    const partial = matches.length > teamLimit || successfulTeams.size < Math.min(matches.length, teamLimit);
    const resolved = await Promise.all([...games.values()].map(game =>
      game._sportKey === "nfl" ? addDirectvGuideData(game, "nfl") : game
    ));
    return res.json({ status: "ok", days, partial, games: resolved });
  } catch (error) {
    console.error("Team schedule search error:", error);
    return res.status(500).json({ status: "error", days, games: [] });
  }
});

router.get("/next", async (req, res) => {
  const query = String(req.query.q || "").trim();
  const providerKey = String(req.query.provider || "directv").toLowerCase().trim();
  if (!query) return res.json({ status: "ok", query, count: 0, games: [] });
  try {
    const leagueResults = await Promise.allSettled(Object.entries(SPORTS).map(async ([sportKey, config]) => {
      if (Array.isArray(config?.leagues)) return [];
      const teamData = await fetchLeagueTeams(config);
      const teams = extractTeams(teamData).filter((team) => teamMatchesNextSearch(team, query)).slice(0, 8);
      const games = await Promise.all(teams.map((team) => nextGameForTeam(sportKey, config, team, providerKey)));
      return games.filter(Boolean);
    }));
    const allGames = leagueResults.filter((result) => result.status === "fulfilled").flatMap((result) => result.value).filter(Boolean);
    const deduped = [];
    const seen = new Set();
    for (const game of allGames.sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime())) {
      const key = `${game._sportKey}:${game.searchTeamId}:${game.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(game);
    }
    return res.json({ status: "ok", query, count: deduped.length, games: deduped });
  } catch (error) {
    console.error("Next-game search error:", error);
    return res.status(500).json({ status: "error", query, count: 0, games: [] });
  }
});

router.get("/", async (req, res) => {
  const sportKey = String(req.query.sport ?? "mlb").toLowerCase().trim();
  const config = SPORTS[sportKey];
  if (!config) return res.status(400).json({ status: "error", message: "Unsupported sport" });
  const date = normalizeDate(req.query.date);
  const providerKey = String(req.query.provider ?? "directv").toLowerCase().trim();
  try {
    const key = JSON.stringify([sportKey, date, providerKey]);
    const payload = await pendingSchedules.run(key, async () => {
      const baseGames = await getBaseGames(sportKey, config, date);
      const resolvedGames = baseGames.map((game) => {
        const resolved = resolveGame(game, providerKey);
        if (sportKey === "nfl" && date === "20261207" && /Cowboys$/i.test(game.away) && /Seahawks$/i.test(game.home)) {
          const alternateLabels = { "209": "ESPN2 ManningCast", "212": "NFL Network Next Gen Stats" };
          for (const channel of resolved.directv) {
            if (alternateLabels[channel.directvChannel]) channel.network = alternateLabels[channel.directvChannel];
          }
        }
        return resolved;
      });
      const games = await Promise.all(resolvedGames.map((game) => addDirectvGuideData(game, sportKey)));
      return {
        status: "ok", sport: sportKey, date, provider: providerKey, count: games.length,
        leagues: Array.isArray(config?.leagues) ? config.leagues.map((league) => league.label) : undefined,
        divisions: sportKey === "ncaaf" ? ["FBS", "FCS", "DII", "DIII"] : undefined,
        rankingSource: sportKey === "ncaaf" ? (games.find((g) => g?.rankingPoll)?.rankingPoll || null) : undefined,
        rankingWeek: sportKey === "ncaaf" ? (games.find((g) => g?.rankingWeek != null)?.rankingWeek ?? null) : undefined,
        rankingSeason: sportKey === "ncaaf" ? (games.find((g) => g?.rankingSeason != null)?.rankingSeason ?? null) : undefined,
        rankingHealthy: sportKey === "ncaaf" ? Boolean(games.find((g) => g?.rankingHealthy === true)) : undefined,
        rankedTeamCount: sportKey === "ncaaf" ? new Set(games.flatMap((g) => [Number(g?.awayRank) >= 1 && Number(g?.awayRank) <= 25 ? String(g?.awayTeamId || g?.away || "") : null, Number(g?.homeRank) >= 1 && Number(g?.homeRank) <= 25 ? String(g?.homeTeamId || g?.home || "") : null]).filter(Boolean)).size : undefined,
        games
      };
    });
    return res.json(payload);
  } catch (error) {
    console.error("Resolve route error:", error);
    return res.status(500).json({ status: "error", message: "Could not resolve games" });
  }
});

export default router;
