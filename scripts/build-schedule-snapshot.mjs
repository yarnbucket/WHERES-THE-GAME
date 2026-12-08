import { readFile, writeFile } from "node:fs/promises";

const api = "https://wheres-the-game.onrender.com";
const app = await readFile(new URL("../app.html", import.meta.url), "utf8");
const catalog = app.slice(app.indexOf("const SPORT_CATALOG"), app.indexOf("const sportLabels"));
const sports = [...catalog.matchAll(/\{id:"([^"]+)"[^\n]*?live:true/g)].map(match => match[1]);
if (!sports.length) throw new Error("WTG sport catalog was empty");

const now = new Date();
const parts = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit"
}).formatToParts(now);
const part = type => parts.find(item => item.type === type).value;
const today = new Date(Date.UTC(+part("year"), +part("month") - 1, +part("day")));
const dates = Array.from({ length: 7 }, (_, offset) =>
  new Date(today.getTime() + offset * 86400000).toISOString().slice(0, 10).replaceAll("-", ""));

await fetch(`${api}/health`, { signal: AbortSignal.timeout(65000) }).catch(() => null);
const days = Object.fromEntries(dates.map(date => [date, {}]));
const requests = dates.flatMap(date => sports.map(sport => [date, sport]));
for (let i = 0; i < requests.length; i += 4) {
  await Promise.all(requests.slice(i, i + 4).map(async ([date, sport]) => {
    try {
      const response = await fetch(`${api}/resolve?sport=${sport}&date=${date}&provider=directv`, {
        signal: AbortSignal.timeout(22000)
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (!Array.isArray(data.games) || data.status === "error") throw new Error("Invalid schedule");
      days[date][sport] = data.games
        .filter(game => Date.parse(game.startTime) >= now.getTime())
        .map(({ homeScore, awayScore, completed, state, ...game }) => ({ ...game, status: "Scheduled" }));
    } catch (error) {
      console.warn(date, sport, error.message);
    }
  }));
}
if (!Object.values(days).some(day => Object.keys(day).length)) throw new Error("No feeds responded");
await writeFile(process.argv[2], JSON.stringify({ updatedAt: now.toISOString(), days })+"\n");
