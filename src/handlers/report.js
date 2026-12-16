// AI race report (Apps Script genRaceReportFromData, ported). Gemini key: GEMINI_API_KEY in .env, else settings.GEMINI_API_KEY.
const D = require("../scoring/data");
const { checkAccess } = require("../access");

const PROMPT = `
Role: Factual Sports Correspondent.

Operational Logic:
- Logic: Open with Regatta/Championship name, round number AND date. Summarize the 1-2 lead performers. Summarize the day's racing as a whole. Mention the major mover.
- Use the provided "standings" (net scores already include discards); do not recalculate.

Mapping Instructions:
- Always cross-reference [Members] with the [Sail Numbers] in parenthesis and use full names in the report.
- Use low-score system and Treat 'DNS' or 'DNF' as a last-place finish +1 for scoring logic purposes when calculating standings impact.

Constraints:
- Maximum length: 2 full paragraphs.
- Narrative Prose Only: Do not use headings, subheadings, bullet points, or tables, do not repeat class if it is in the regattaName.
- Do not list individual race-by-race results and Do not list the full standings nor list all participants.
- **Selection Rule**: Only mention the top 2 performers of the day.
- Strict Objectivity: Stick only to the provided facts. Do not invent "stories", "drama", or "external conditions".
- ignore sailors at the bottom of the table with equal points completely
`;
const DIRS = ["N","NNE","NE","ENE","E","ESE","SE","SSE","S","SSW","SW","WSW","W","WNW","NW","NNW"];
const mins = t => { const m = String(t || "").match(/(\d+):(\d+)/); return m ? +m[1] * 60 + +m[2] : null; };
const dayOf = v => { const t = String(v || ""), m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`; const i = t.match(/^(\d{4}-\d{2}-\d{2})/); return i ? i[1] : ""; };

/** Hourly observations overlapping the race window. */
function weatherFor(db, date, start, end) {
  const day = dayOf(date), s = mins(start), e = mins(end);
  if (!day || s === null || e === null) return [];
  return db.prepare("SELECT * FROM weather_hourly_actual WHERE substr(\"at\",1,10) = ? ORDER BY \"at\"").all(day).filter(r => {
    const h = Number(String(r.at).slice(11, 13)); return h * 60 <= e && (h + 1) * 60 > s;
  }).map(r => ({ time: String(r.at).slice(11, 16), windFrom: DIRS[Math.round((r.wind_direction || 0) / 22.5) % 16], windKnots: r.wind_kmh, tempC: r.temp_c,
    feelsLikeC: r.feels_like_c, humidityPct: r.humidity_pct, rainMm: r.rain_mm || 0, pressureHpa: r.pressure_hpa }));
}

/** Series table before this round, so the report can say who moved. */
function leaderboard(db, d) {
  try {
    const st = D.standings(db, d.seriesId, d.season);
    return { name: d.regattaName, round: "Round No: " + (st.rounds ? st.rounds.length + 1 : d.roundNo),
      data: st.rows.map(r => [r.rank, r.member, r.sail || r.sailNo || "", r.net ?? r.total ?? ""]) };
  } catch (_) { return { name: "None found", round: 0, data: [] }; }
}

const genReport = async (p, { db, user, config, fetch: doFetch }) => {
  try {
    checkAccess(db, user, "results", "RaceResultsArchive", "w");
    const d = p.data || {};
    const key = process.env.GEMINI_API_KEY || (db.prepare("SELECT value FROM settings WHERE key = 'GEMINI_API_KEY'").get() || {}).value;
    if (!key) return { success: false, error: "Error: GEMINI_API_KEY is not set (.env or settings)" };
    const model = process.env.GEMINI_MODEL || "gemini-flash-latest";
    const info = { eventID: d.eventID, regattaDate: d.regattaDate, startTime: d.startTime, endTime: d.endTime, championshipName: d.regattaName, className: d.className, competitorCount: d.competitorCount };
    const collected = JSON.stringify({ raceInfo: info, members: d.entries, races: d.races, standings: d.standings, leaderboard: leaderboard(db, d), weather: weatherFor(db, d.regattaDate, d.startTime, d.endTime) });
    const res = await (doFetch || fetch)(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ system_instruction: { parts: [{ text: PROMPT }] },
        contents: [{ parts: [{ text: "Generate the full report from this data. Do not truncate the summary: " + collected }] }],
        generationConfig: { temperature: 0.1, maxOutputTokens: 10400, topP: 0.95 } }) });
    const j = await res.json(), text = j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts[0].text;
    if (!text) return { success: false, error: "Error: Could not generate a full response" + (j.error ? ": " + j.error.message : "") };
    return { report: "AI Generated report, PLEASE READ CAREFULLY:" + text };
  } catch (e) { return { success: false, error: "Error: " + (e.message || e) }; }
};

module.exports = { genReport, weatherFor };
