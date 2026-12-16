// HomePage Data API (Apps Script "HomePage Data API/Code.js") on SQLite: what Home's front page reads
// (latest results, membership stats, member / boat / application / average-score-request lists, one bootstrap bundle).
// Served publicly at /homedata (src/home-api.js). admin.html's "Clear cache" calls the gateway action clearCache.
const D = require("../scoring/data");

const TOP_FINISHERS = 8;
const s = v => String(v ?? "").trim();
const yes = v => /^(true|yes|1)$/i.test(s(v));
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-10-03..." or "03/10/2026" to a local Date (null if unreadable). */
function toDate(v) {
  const t = s(v); let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return m ? new Date(+m[3], +m[2] - 1, +m[1]) : null;
}
const dmy = v => { const d = toDate(v); return d ? `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}` : s(v); };
const startMs = v => { const m = s(v).match(/(\d{1,2}):(\d{2})/); return m ? (+m[1] * 60 + +m[2]) * 60000 : 0; };
const counts = (rows, fallback) => {
  const n = {}; for (const r of rows) { const k = s(r) || fallback; n[k] = (n[k] || 0) + 1; }
  return Object.keys(n).sort((a, b) => n[b] - n[a]).map(k => ({ name: k, count: n[k] }));
};
const total = b => b.reduce((t, x) => t + x.count, 0);

function latestResults(db, now = new Date()) {
  try {
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59);
    let best = null;
    for (const e of db.prepare("SELECT * FROM events WHERE lower(trim(results)) = 'processed'").all()) {
      const d = toDate(e.date); if (!d || d > today) continue;
      const key = d.getTime() + startMs(e.start);
      if (!best || key > best.key) best = { e, d, key };
    }
    if (!best) throw new Error("No processed events found in Event Data.");
    const { e, d } = best, cls = s(e.class), type = s(e.regatta_type), name = s(e.event_name) || (cls + " " + type).trim();
    const round = db.prepare("SELECT * FROM rounds WHERE trim(event_id) = ?").get(s(e.hex_key));
    return {
      ok: true,
      event: { roundLabel: round && round.round_no ? "Round " + round.round_no : s(e.round_no) ? "Round " + s(e.round_no) : "Latest Round",
        championship: name, seriesName: name, seriesId: s(e.series_id), className: cls, boatClass: cls, racedOn: dmy(e.date) },
      results: round ? topFinishers(db, round) : [],
      workbook: "",
    };
  } catch (err) {
    return { ok: false, event: { roundLabel: "-", championship: "Awaiting Results", racedOn: "-" }, results: [], workbook: "", error: s(err.message) };
  }
}

/** Top of the round, ranked by the scoring engine; if the series cannot be scored, by summed stored race points. */
function topFinishers(db, round) {
  const cls = s(round.class), sail = (n, c) => [s(n), c].filter(Boolean).join(" • ");
  try {
    const ctx = D.context(db), series = ctx.seriesById[s(round.series_id).toLowerCase()];
    if (series && series.resolvedFormat) {
      const r = D.loadRounds(db, series, { ...ctx, season: s(round.season) }).find(x => x.eventId === round.event_id);
      if (r) return r.boats.slice(0, TOP_FINISHERS).map((b, i) => ({ pos: i + 1, sailor: s(b.member), sailNo: sail(b.sail, cls), points: String(b.net) }));
    }
  } catch (_) { /* fall through */ }
  const rows = db.prepare(`SELECT r.sail_no, r.member_name, SUM(r.points) pts FROM results r JOIN races k ON k.id = r.race_id
    WHERE k.round_id = ? GROUP BY coalesce(r.boat_id, r.sail_no) ORDER BY pts, r.member_name LIMIT ?`).all(round.id, TOP_FINISHERS);
  return rows.map((r, i) => ({ pos: i + 1, sailor: s(r.member_name), sailNo: sail(r.sail_no, cls), points: r.pts == null ? "" : String(Math.round(r.pts * 100) / 100) }));
}

function membersList(db) {
  const members = db.prepare("SELECT member_name, membership, active, whatsapp, committee FROM members").all()
    .filter(r => s(r.member_name))
    .map(r => ({ name: s(r.member_name), membership: s(r.membership), active: yes(r.active), whatsapp: yes(r.whatsapp), committee: yes(r.committee) }));
  members.sort((a, b) => a.name.localeCompare(b.name));
  return { members };
}

function boatsList(db) {
  const boats = db.prepare("SELECT * FROM class_members WHERE trim(coalesce(boat_id,'')) <> ''").all().map(r => ({
    boatId: s(r.boat_id), active: yes(r.active), member: s(r.member), class: s(r.class), sailNo: s(r.sail_no), model: s(r.model),
    handicap: r.handicap ?? "", hrn: s(r.hrn), gh: yes(r.gh), ghHcap: yes(r.gh) ? (r.gh_hcap ?? "") : null, colour: s(r.hull_colour) }));
  return { boats };
}

function applicationsList(db) {
  const applications = db.prepare("SELECT * FROM applications").all()
    .filter(r => s(r.first_name) || s(r.surname) || s(r.status))
    .map(r => ({ rowId: s(r.row_id), status: s(r.status), timestamp: dmy(r.timestamp), firstName: s(r.first_name), surname: s(r.surname),
      membershipType: s(r.membership_type), club: s(r.name_of_current_club), nominator: s(r.nominating_member_name), seconder: s(r.seconders_member_name),
      votesFor: r.votes_for ?? "", votesAgainst: r.votes_against ?? "", lastUpdated: dmy(r.last_status_updated), approved: s(r.membership_approved), turnAround: s(r.turnaround_time) }));
  return { applications };
}

function reqList(db) {
  const requests = db.prepare("SELECT * FROM avg_score_requests WHERE trim(coalesce(request_id,'')) <> ''").all().map(r => ({
    reqId: s(r.request_id), timestamp: r.timestamp ?? "", member: s(r.member_name), eventId: s(r.event_id), date: r.date ?? "",
    className: s(r.class), regattaType: s(r.regatta_type), conflict: s(r.conflicting_regatta), status: s(r.status), readon: s(r.rejected_reason),
    committee: s(r.decision_by), decisionDate: r.decision_date ?? "", emailSent: s(r.email_sent) }));
  return { requests };
}

function membershipStats(db, now = new Date()) {
  const members = db.prepare("SELECT membership, active, paid_up FROM members WHERE trim(coalesce(id,'')) <> '' OR trim(coalesce(member_name,'')) <> ''").all();
  const mb = counts(members.map(m => m.membership), "Unspecified");
  const apps = db.prepare("SELECT status FROM applications WHERE trim(coalesce(row_id,'')) <> '' OR trim(coalesce(status,'')) <> ''").all();
  const ab = counts(apps.map(a => a.status), "Unknown"), processed = (ab.find(x => x.name === "Processed") || {}).count || 0;
  const bb = counts(db.prepare("SELECT class, active FROM class_members").all().filter(b => yes(b.active)).map(b => b.class), "Unclassified");
  let paid = 0, unpaid = 0;
  for (const m of members) {
    if (!yes(m.active) || !/^(full|affiliate)$/i.test(s(m.membership))) continue;
    yes(m.paid_up) ? paid++ : unpaid++;
  }
  const n = paid + unpaid;
  return { topics: {
    members: { total: total(mb), sub: `Across ${mb.length} member types`, breakdown: mb },
    applications: { total: total(ab), sub: `${total(ab) - processed} in progress`, breakdown: ab },
    boats: { total: total(bb), sub: `Across ${bb.length} classes`, breakdown: bb },
    financial: { total: (n ? Math.round(paid / n * 100) : 0) + "%", sub: `${paid} of ${n} fees up-to-date`, breakdown: [{ name: "Paid Up", count: paid }, { name: "Not Paid", count: unpaid }] },
  }, updatedAt: `${now.getDate()} ${MON[now.getMonth()]} ${now.getFullYear()} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}` };
}

const safe = fn => { try { return fn(); } catch (e) { console.error(e); return null; } };

function bootstrap(db) {
  return {
    latestResults: latestResults(db), stats: safe(() => membershipStats(db)),
    members: safe(() => membersList(db).members), boats: safe(() => boatsList(db).boats),
    applications: safe(() => applicationsList(db).applications), requests: safe(() => reqList(db).requests),
  };
}

/** admin.html "Clear cache": nothing is cached (SQLite is fast), so this only answers success. */
function clearCache() { return { success: true, message: "Nothing to clear: Home data is read live" }; }
clearCache.admin = true;

/**
 * Legacy discovery contract used by the Standings section (Home index.html, resultsManagement.html):
 *   ?ss=<spreadsheetId>            { sheets: [{ name, gid }] }   "Overall Results" then one tab per round
 *   ?ss=<spreadsheetId>&sheet=<n>  { meta, headers, rows }
 * The Overall Results workbooks are gone; ss is the series' SpreadsheetID (or the series id), answered from the stored rounds.
 */
function discovery(db, p) {
  const ss = s(p.ss);
  if (!/^[A-Za-z0-9_-]{2,}$/.test(ss)) return { error: 'Parameter "ss" must be a valid spreadsheet ID.' };
  const row = db.prepare("SELECT id FROM series WHERE trim(spreadsheet_id) = ? OR lower(trim(id)) = lower(?)").get(ss, ss);
  const ctx = D.context(db), series = row && ctx.seriesById[s(row.id).toLowerCase()];
  if (!series) return { error: "Not permitted" };
  if (!series.resolvedFormat) return { error: series.name + " has no valid racing format" };
  const st = D.standings(db, series.id, ctx.season, ctx), rounds = D.loadRounds(db, series, ctx);
  const rnames = st.rounds.map(r => "Round " + r.roundNo), OVERALL = "Overall Results";
  if (!p.sheet) return { sheets: [{ name: OVERALL, gid: 0 }, ...st.rounds.map((r, i) => ({ name: rnames[i], gid: r.roundNo }))] };
  const meta = [series.name, st.season, st.rounds.length + " rounds", st.scoringSystem];
  if (s(p.sheet) === OVERALL) {
    const cell = (r, j) => { const v = r.scores[j]; return typeof v !== "number" ? "" : r.drops[j] ? `(${v})` : r.avg[j] ? v + "*" : v; };
    return { meta, headers: ["Pos", "Member Name", "Sail #", ...st.rounds.map(r => "R" + r.roundNo), "Total", "Drop", "ATT"],
      rows: st.rows.map(r => [r.rank, r.member, r.sail, ...st.rounds.map((_, j) => cell(r, j)), r.net, r.discardSum, r.att]) };
  }
  const i = rnames.indexOf(s(p.sheet));
  if (i < 0) return { error: "Sheet not found: " + s(p.sheet) };
  const rd = rounds.find(x => x.roundNo === st.rounds[i].roundNo), n = Math.max(0, ...rd.boats.map(b => b.finishes.length));
  return { meta, headers: ["Pos", "Member Name", "Sail #", ...Array.from({ length: n }, (_, k) => "R" + (k + 1)), "Result"],
    rows: rd.boats.map((b, k) => [k + 1, b.member, b.sail, ...Array.from({ length: n }, (_, m) => b.finishes[m] ?? ""), b.net]) };
}

/** The coming weekend's events with the stored forecast, for the club website (?action=weekend). */
function weekendEvents(db, now = new Date()) {
  const today = now.toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" });
  const addDays = (ymd, k) => new Date(Date.parse(ymd + "T00:00:00Z") + k * 86400000).toISOString().slice(0, 10);
  const isWeekend = ymd => [0, 6].includes(new Date(ymd + "T00:00:00Z").getUTCDay());
  const rows = db.prepare("SELECT * FROM events").all().map(e => {
    const d = toDate(e.date);
    return d && { e, date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`,
      slot: s(e.start) + "|" + s(e.class).toLowerCase(), moved: s(e.results).toLowerCase() === "rescheduled" };
  }).filter(r => r && r.date >= today && isWeekend(r.date));
  // A rescheduled entry that has a replacement in the same slot is not shown twice
  const list = rows.filter(r => !r.moved || !rows.some(o => !o.moved && o.date === r.date && o.slot === r.slot))
    .sort((a, b) => a.date.localeCompare(b.date) || startMs(a.e.start) - startMs(b.e.start));
  if (!list.length) return { ok: true, days: [] };
  const first = list[0].date, last = new Date(first + "T00:00:00Z").getUTCDay() === 6 ? addDays(first, 1) : first;
  const forecast = db.prepare('SELECT * FROM weather_daily_forecast WHERE "date" = ?');
  const days = [...new Set(list.filter(r => r.date <= last).map(r => r.date))].map(date => {
    const w = forecast.get(date);
    return { date,
      events: list.filter(r => r.date === date).map(({ e }) => ({
        name: s(e.event_name).replace(/^\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}\s+/, "") || (s(e.class) + " " + s(e.regatta_type)).trim(),
        start: s(e.start), finish: s(e.finish), status: s(e.results) })),
      weather: w ? { code: w.weather_code, min: w.temperature_2m_min, max: w.temperature_2m_max, windMean: w.wind_speed_10m_mean, windMax: w.wind_speed_10m_max,
        windDir: w.winddirection_10m_dominant, rain: w.precipitation_sum, uv: w.uv_index_max } : null };
  });
  return { ok: true, days };
}

/** Current notices for the club website noticeboard (?action=getNotices): Notes of type Notice, inside their publish window. */
function notices(db, now = new Date()) {
  const today = now.toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" });
  const addDays = (ymd, k) => new Date(Date.parse(ymd + "T00:00:00Z") + k * 86400000).toISOString().slice(0, 10);
  const ymd = v => { const d = toDate(v); return d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : ""; };
  const values = db.prepare("SELECT * FROM notes WHERE lower(trim(type)) = 'notice' AND lower(trim(coalesce(status,''))) <> 'complete'").all().map(n => {
    const published = ymd(n.publish_date) || ymd(n.date), days = parseInt(n.publish_days, 10);
    return { title: s(n.topic), text: s(n.note), published, expires: published && days > 0 ? addDays(published, days - 1) : "",   // blank days = no expiry
      links: s(n.links).split(/\r?\n/).map(s).filter(Boolean).map(l => { const i = l.lastIndexOf("|"); return { label: s(l.slice(0, Math.max(i, 0))), url: s(l.slice(i + 1)) }; }) };
  }).filter(n => (!n.published || n.published <= today) && (!n.expires || n.expires >= today))
    .sort((a, b) => b.published.localeCompare(a.published));
  return { success: true, values };
}

/** One public Home Data API call: { action, key? } to the JSON Home expects. */
function homeData(db, config, p) {
  const a = s(p.action);
  try {
    if (a === "clearCache") {
      if (!config.internalKey || p.key !== config.internalKey) return { error: "Forbidden" };
      return clearCache();
    }
    if (a === "latestResults") return latestResults(db);
    if (a === "weekend") return weekendEvents(db);
    if (a === "getNotices") return notices(db);
    if (a === "membershipStats") return membershipStats(db);
    if (a === "membersList") return membersList(db);
    if (a === "applicationsList") return applicationsList(db);
    if (a === "boatsList") return boatsList(db);
    if (a === "reqList") return reqList(db);
    if (a === "bootstrap") return bootstrap(db);
    if (p.ss) return discovery(db, p);
    return { error: "Unknown request. Use action=bootstrap, latestResults, membershipStats, membersList, applicationsList, boatsList or reqList." };
  } catch (e) { return { error: s(e.message) }; }
}

module.exports = { clearCache, homeData, weekendEvents, notices, latestResults, membershipStats, membersList, boatsList, applicationsList, reqList, bootstrap };
