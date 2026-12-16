// generateSeasonFixtures + confirmSeasonFixtures. Port of the Apps Script "Season Fixture Generator" (Code.js).
// Step 1 writes the season's fixtures to the events table as a draft. Step 2 (confirm) sends the season to ARYA.
const arya = require("../arya");
const { toDate } = require("./calendar");

const SLOTS = [{ name: "AM", start: "11:00", finish: "13:00" }, { name: "PM", start: "14:00", finish: "16:00" }];
const SOCIAL_SERIES_ID = "SS";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const s = v => String(v ?? "").trim();
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const weekNum = v => {
  const t = s(v).toLowerCase(), words = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5 };
  if (words[t]) return words[t];
  const m = t.match(/\d+/), n = m ? +m[0] : 0;
  return n >= 1 && n <= 5 ? n : 0;
};
const parseWeeks = v => [...new Set(s(v).split(/[,;/&]|\band\b/i).map(weekNum).filter(Boolean))];
function slotOf(v) {
  const t = s(v).toUpperCase();
  if (!t) return "";
  if (t.startsWith("MORN") || (t[0] === "A" && !t.startsWith("AFT"))) return "AM";
  return t.startsWith("AFT") || t[0] === "P" ? "PM" : "";
}
function monthIndex(tok) {
  const t = s(tok).toLowerCase().replace(/\.$/, "");
  if (/^\d{1,2}$/.test(t)) return +t >= 1 && +t <= 12 ? +t - 1 : -1;
  return ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(t.slice(0, 3));
}

/** Series with a week-of-month and a slot, from the series table (Racing Formats "Series" sheet). */
function readSeries(db) {
  const out = [];
  for (const r of db.prepare("SELECT id, series_name, allowed_classes, week_of_month, time FROM series").all()) {
    const weeks = parseWeeks(r.week_of_month), time = slotOf(r.time);
    if (!weeks.length || !time) continue;
    const name = s(r.series_name), cls = s(r.allowed_classes) || "General";
    const type = name.toLowerCase().startsWith(cls.toLowerCase() + " ") ? name.slice(cls.length + 1).trim() : name;
    out.push({ id: s(r.id), name, cls, type, weeks, time });
  }
  return out;
}

/** currentSeason, currentSeasonStart, currentSeasonEnd, sailingMonths: from the request, then settings, then variables. */
function readSeasonConfig(db, p = {}) {
  const get = key => {
    if (p[key] !== undefined && p[key] !== "") return [].concat(p[key]);
    const st = db.prepare("SELECT value FROM settings WHERE key = ?").get(key);
    if (st && s(st.value)) return [st.value];
    return db.prepare("SELECT value FROM variables WHERE name = ? ORDER BY position").all(key).map(r => r.value).filter(v => s(v));
  };
  const name = s(get("currentSeason")[0]), start = toDate(get("currentSeasonStart")[0]), end = toDate(get("currentSeasonEnd")[0]);
  let months = get("sailingMonths").map(s); if (months.length === 1 && months[0].includes(",")) months = months[0].split(",").map(s);
  if (!name) throw new Error("currentSeason is not set");
  if (!start) throw new Error("currentSeasonStart is not a valid date");
  if (!end) throw new Error("currentSeasonEnd is not a valid date");
  if (!months.length) throw new Error("sailingMonths is not set");
  if (start > end) throw new Error("currentSeasonStart is after currentSeasonEnd");
  return { name, start, end, monthIndexes: months.map(monthIndex).filter(i => i >= 0) };
}

/** Every Saturday of every sailing month inside the season: two slots each; a series fills a slot, else Social. */
function buildSchedule(season, series) {
  const events = [];
  for (let c = new Date(season.start.getFullYear(), season.start.getMonth(), 1); c <= season.end; c = new Date(c.getFullYear(), c.getMonth() + 1, 1)) {
    if (!season.monthIndexes.includes(c.getMonth())) continue;
    for (let d = 1, n = new Date(c.getFullYear(), c.getMonth() + 1, 0).getDate(); d <= n; d++) {
      const day = new Date(c.getFullYear(), c.getMonth(), d);
      if (day.getDay() !== 6 || day < season.start || day > season.end) continue;
      const wom = Math.ceil(d / 7);
      for (const slot of SLOTS) {
        const hits = series.filter(x => x.weeks.includes(wom) && x.time === slot.name);
        if (hits.length) hits.forEach(series => events.push({ date: day, slot, series }));
        else events.push({ date: day, slot, series: null });
      }
    }
  }
  return events;   // already chronological: months, then days, then slots
}

function newHexKey(db) {
  for (;;) {
    const k = Array.from({ length: 8 }, () => Math.floor(Math.random() * 16).toString(16).toUpperCase()).join("");
    if (!db.prepare("SELECT 1 FROM events WHERE upper(trim(hex_key)) = ?").get(k)) return k;
  }
}

function generateSeasonFixtures(p, { db, user }) {
  try {
    const season = readSeasonConfig(db, p), events = buildSchedule(season, readSeries(db));
    if (!events.length) return { success: false, error: "Error: no Saturdays found for the sailing months between the season start and end dates. Nothing was written." };
    const have = db.prepare("SELECT status FROM fixture_batches WHERE season = ?").get(season.name);
    if (have && !p.force) return { success: false, exists: true, status: have.status, error: `Error: fixtures for ${season.name} were already generated (${have.status}). Send force:true to add them again.` };
    const ins = db.prepare(`INSERT INTO events (hex_key, month, date, start, finish, class, regatta_type, event_type, season, event, results, event_name, series_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    db.transaction(() => {
      for (const ev of events) {
        const sr = ev.series, cls = sr ? sr.cls : "Social", type = sr ? sr.type : "Social Sailing";
        // Social rows get a key too (Apps Script left it blank); a key keeps every event addressable in smmcApp.
        ins.run(newHexKey(db), MONTHS[ev.date.getMonth()], iso(ev.date), ev.slot.start, ev.slot.finish, cls, type, sr ? "Competition" : "Social",
          season.name, `${ev.slot.start} - ${ev.slot.finish} ${cls} ${type}`, sr ? "Not Started" : "No Score", sr ? sr.name : "Social Sailing", sr ? sr.id : SOCIAL_SERIES_ID);
      }
      db.prepare(`INSERT INTO fixture_batches (season, status, events, created_at, created_by) VALUES (?, 'draft', ?, datetime('now'), ?)
        ON CONFLICT(season) DO UPDATE SET status='draft', events=excluded.events, created_at=excluded.created_at, created_by=excluded.created_by, confirmed_at=NULL, confirmed_by=NULL`)
        .run(season.name, events.length, user && user.email || "");
    })();
    const comp = events.filter(e => e.series).length;
    return { success: true, season: season.name, status: "draft", needsConfirm: true, eventsCreated: events.length, competitionEvents: comp, socialEvents: events.length - comp };
  } catch (e) { return { success: false, error: "Error: " + e.message }; }
}

/** Step 2: marks the season confirmed and sends its competition events to ARYA (social events are not sent). */
async function confirmSeasonFixtures(p, ctx) {
  try {
    const season = s(p.season) || (db => (db.prepare("SELECT season FROM fixture_batches WHERE status = 'draft' ORDER BY created_at DESC LIMIT 1").get() || {}).season)(ctx.db);
    const b = season && ctx.db.prepare("SELECT * FROM fixture_batches WHERE season = ?").get(season);
    if (!b) return { success: false, error: "Error: no generated fixtures to confirm" };
    if (!ctx.config.msrApiKey) return { success: false, error: "Error: MSR_API_KEY is not set, so nothing can be sent to ARYA" };
    const r = await arya.syncEvents(ctx, { season });
    // Confirmed once every competition event is on ARYA; failures stay listed and a repeat confirm retries only those.
    if (!r.failed.length) ctx.db.prepare("UPDATE fixture_batches SET status='confirmed', confirmed_at=datetime('now'), confirmed_by=? WHERE season=?").run(ctx.user && ctx.user.email || "", season);
    return { success: true, season, status: r.failed.length ? "draft" : "confirmed", pushed: r.pushed, skipped: r.skipped, failed: r.failed };
  } catch (e) { return { success: false, error: "Error: " + e.message }; }
}

generateSeasonFixtures.admin = true; confirmSeasonFixtures.admin = true;   // ASSUMPTION: Apps Script allowed editor and admin; relax if needed
module.exports = { generateSeasonFixtures, confirmSeasonFixtures, buildSchedule, readSeries, readSeasonConfig };
