// Calendar web app actions the capture page uses (Apps Script "Annual Calendar Automation/Web App.js"), on the events table:
// calendar feed, getEvent, setResults (event status), and the capture draft store (loadCapture / saveCapture / listLive / getCaptureView).
const DAY = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"], MON = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const LOCK_MS = 120000;                               // a capture lock lapses 2 min after the capturer's last save
const ALLOWED = ["Not Started", "No Score", "In Progress", "Captured", "Abandoned"], TARGETS = [...ALLOWED, "Processed"];
const VIEWER_SOCIAL = ["Not Started", "No Score", "In Progress", "Abandoned", "Processed"];
const s = v => String(v ?? "").trim();

/** "2026-10-03" / "2026-10-03 09:00" / "03/10/2026" to a local-time Date (null if unreadable). */
function toDate(v) {
  const t = s(v); let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return m ? new Date(+m[3], +m[2] - 1, +m[1]) : null;
}
const hhmm = v => { const m = s(v).match(/(\d{1,2}):(\d{2})/); return m ? m[1].padStart(2, "0") + ":" + m[2] : s(v); };
const season = d => (d.getMonth() >= 6 ? `${d.getFullYear()}-${String(d.getFullYear() + 1).slice(-2)}` : `${d.getFullYear() - 1}-${String(d.getFullYear()).slice(-2)}`);

/** hex_key -> round number: events of the same season + class + regatta type, counted in date order. */
function roundMap(events) {
  const rows = events.map(e => ({ k: e.hex_key, d: toDate(e.date), cls: s(e.class), type: s(e.regatta_type), season: s(e.season) }))
    .filter(r => r.k && r.d && r.cls && r.type).sort((a, b) => a.d - b.d);
  const n = {}, out = {};
  for (const r of rows) { const g = (r.season || season(r.d)) + "|" + r.cls + "|" + r.type; n[g] = (n[g] || 0) + 1; out[r.k] = n[g]; }
  return out;
}

function shape(e, d, rounds) {
  const round = s(e.round_no) || rounds[e.hex_key] || "";
  return {
    hexKey: e.hex_key, classImage: "", dateLabel: DAY[d.getDay()] + " " + String(d.getDate()).padStart(2, "0") + " " + MON[d.getMonth()],
    sortDate: d.getTime(), startTime: hhmm(e.start), finishTime: hhmm(e.finish), boatClass: e.class, regattaType: e.regatta_type,
    competition: e.event_type, eventName: e.event_name || (s(e.class) + " " + s(e.regatta_type) + (round ? " Rd " + round : "")).trim(),
    season: s(e.season) || season(d), roundNum: round, results: s(e.results) || "Not Started", seriesID: e.series_id || "", regattaId: e.series_id || "" };
}

/** GET type=calendar: events from yesterday to the end of the month after next, by month, plus regional events. */
function calendarFeed(db, now = new Date()) {
  const events = db.prepare("SELECT * FROM events").all(), rounds = roundMap(events);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1), end = new Date(yesterday.getFullYear(), yesterday.getMonth() + 3, 0, 23, 59, 59);
  const buckets = {}, add = (d, ev) => { const k = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"); (buckets[k] = buckets[k] || { monthLabel: MONTHS[d.getMonth()] + " " + d.getFullYear(), events: [] }).events.push(ev); };
  for (const e of events) { const d = toDate(e.date); if (d && d >= yesterday && d <= end) add(d, shape(e, d, rounds)); }
  for (const r of db.prepare("SELECT * FROM regional_events").all()) {
    const d = toDate(r.date); if (!d || d < yesterday || d > end) continue;
    add(d, { hexKey: "reg-" + r.url, regional: true, url: r.url, state: r.state, dateLabel: DAY[d.getDay()] + " " + String(d.getDate()).padStart(2, "0") + " " + MON[d.getMonth()], startTime: "", boatClass: r.class, eventName: r.name, sortDate: d.getTime() });
  }
  return { months: Object.keys(buckets).sort().map(k => ({ ...buckets[k], events: buckets[k].events.sort((a, b) => a.sortDate - b.sortDate) })) };
}

const isSocial = (db, key) => { const e = db.prepare("SELECT class, event_type FROM events WHERE trim(hex_key) = ?").get(s(key)); const soc = x => s(x).toLowerCase() === "social"; return !!e && (soc(e.class) || soc(e.event_type)); };

function getEvent(p, { db }) {
  const key = s(p.event); if (!key) return { success: false, error: "Error: event is required" };
  const e = db.prepare("SELECT * FROM events WHERE trim(hex_key) = ?").get(key);
  if (!e) return { success: true, found: false };
  if (s(e.results).toLowerCase() === "processing") return { success: true, found: false, status: "Processing" };
  const d = toDate(e.rescheduled_date) || toDate(e.date);
  if (!d) return { success: false, error: "Error: Event has no valid date" };
  const rounds = roundMap(db.prepare("SELECT * FROM events").all());
  return { success: true, found: true, months: [{ monthLabel: MONTHS[d.getMonth()] + " " + d.getFullYear(), events: [shape(e, d, rounds)] }] };
}

function setResults(p, { db, user }) {
  const key = s(p.hexKey);
  if (!key || !TARGETS.includes(p.results)) return { error: "Invalid hexKey or results" };
  if (user && user.role === "viewer" && !(VIEWER_SOCIAL.includes(p.results) && isSocial(db, key))) return { success: false, code: "FORBIDDEN", error: "Forbidden" };
  const e = db.prepare("SELECT results FROM events WHERE trim(hex_key) = ?").get(key);
  if (!e) return { error: "Event not found: " + key };
  const cur = s(e.results) || "Not Started";
  if (!ALLOWED.includes(cur)) return { success: false, skipped: true, current: cur };   // Processing / Processed are left alone
  if (cur !== p.results) db.prepare("UPDATE events SET results = ? WHERE trim(hex_key) = ?").run(p.results, key);
  return { success: true, results: p.results };
}

/** Marks an event Processed once its results are scored (called after a successful save). */
function markProcessed(db, eventId) { db.prepare("UPDATE events SET results = 'Processed' WHERE trim(hex_key) = ? AND (results IS NULL OR results IN ('', 'Not Started', 'No Score', 'In Progress', 'Captured'))").run(s(eventId)); }

const noCapture = u => !["coord", "editor", "admin"].includes(u && u.role);
const forbidden = { success: false, code: "FORBIDDEN", error: "Forbidden" };

function loadCapture(p, { db, user }) {
  if (noCapture(user)) return forbidden;
  const key = s(p.hexKey); if (!key) return { success: false, error: "Error: hexKey is required" };
  const r = db.prepare("SELECT * FROM capture_drafts WHERE hex_key = ?").get(key), held = !!(r && r.locked_by && r.locked_by !== user.email && Number(r.lock_expires) > Date.now());
  return { success: true, found: !!r, rev: r ? Number(r.rev) : 0, state: r ? r.state : "", lockedBy: held ? r.locked_by : "" };
}

function saveCapture(p, { db, user }) {
  if (noCapture(user)) return forbidden;
  const key = s(p.hexKey); if (!key) return { success: false, error: "Error: hexKey is required" };
  return db.transaction(() => {
    const r = db.prepare("SELECT * FROM capture_drafts WHERE hex_key = ?").get(key), now = Date.now();
    const held = !!(r && r.locked_by && r.locked_by !== user.email && Number(r.lock_expires) > now);
    if (held && !p.takeover) return { success: false, locked: true, lockedBy: r.locked_by };
    if (r && Number(r.rev) !== Number(p.baseRev)) return { success: false, conflict: true, rev: Number(r.rev) };
    const rev = (r ? Number(r.rev) : 0) + 1, status = (p.view && p.view.status) === "sent" ? "sent" : "live";
    db.prepare(`INSERT INTO capture_drafts (hex_key, rev, state, view, locked_by, lock_expires, updated, updated_by, status) VALUES (?,?,?,?,?,?,?,?,?)
      ON CONFLICT(hex_key) DO UPDATE SET rev=excluded.rev, state=excluded.state, view=excluded.view, locked_by=excluded.locked_by, lock_expires=excluded.lock_expires, updated=excluded.updated, updated_by=excluded.updated_by, status=excluded.status`)
      .run(key, rev, p.state ?? "", JSON.stringify(p.view || {}), user.email, now + LOCK_MS, now, user.email, status);
    return { success: true, rev };
  })();
}

const listLive = (p, { db }) => ({ success: true, events: db.prepare("SELECT * FROM capture_drafts WHERE status = 'live' AND ? - updated < 43200000").all(Date.now())
  .map(r => ({ hexKey: r.hex_key, title: (JSON.parse(r.view || "{}").title) || r.hex_key, updated: r.updated })) });

function getCaptureView(p, { db }) {
  const key = s(p.hexKey); if (!key) return { success: false, error: "Error: hexKey is required" };
  const r = db.prepare("SELECT * FROM capture_drafts WHERE hex_key = ?").get(key);
  return { success: true, found: !!r, updated: r ? r.updated : 0, view: r ? JSON.parse(r.view || "{}") : null };
}

module.exports = { calendarFeed, getEvent, setResults, loadCapture, saveCapture, listLive, getCaptureView, markProcessed, toDate };
