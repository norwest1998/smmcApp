// What the Results Management page still asks the old file gateway and results scheduler for, answered from results_submissions
// instead of Drive folders. A file id is a submission id. pending = waiting to be scored, error = needs correction, processed = scored.
//   listFolder (processed | upload | overall), readFile, getResultsFile, listErrorFiles, requeueFile, triggerResults
const D = require("../scoring/data");
const R = require("./results");
const { checkAccess } = require("../access");

const s = v => String(v ?? "").trim();
const guard = fn => (p, c) => { try { return fn(p, c); } catch (e) { return { success: false, error: "Error: " + (e.message || e) }; } };
const read = (db, user) => checkAccess(db, user, "results", "RaceResultsArchive", "r");
const stamp = r => r.processed_at || r.submitted_at;
const isoDate = v => { const t = s(v); let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return m[0]; m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : ""; };

/** "<yyyy-mm-dd> <name> Rd<n> [HEXKEY].json", the name the old processor gave files (the page reads the [HEXKEY] token). */
function fileName(row, raw) {
  const hex = s(row.event_id || raw.eventID).toUpperCase();
  return `${isoDate(raw.regattaDate) || s(row.submitted_at).slice(0, 10)} ${s(raw.regattaName || raw.seriesId || raw.series) || "Results"} Rd${s(raw.roundNo)}` +
    (/^[A-F0-9]{8}$/.test(hex) ? ` [${hex}]` : "") + ".json";
}
const parse = row => { try { return JSON.parse(row.payload); } catch (_) { return {}; } };
const entry = row => { const raw = parse(row); return { id: String(row.id), name: fileName(row, raw), createdTime: stamp(row), created: stamp(row), description: row.error ? "Error: " + row.error : "" }; };

const listFolder = guard((p, { db, user }) => {
  read(db, user);
  const folder = s(p.folder).toLowerCase();
  if (folder === "overall") {
    const season = D.season(db);
    const rows = db.prepare(`SELECT se.id, se.series_name, se.allowed_classes, se.spreadsheet_id, max(r.processed_date) last FROM series se
      JOIN rounds r ON lower(trim(r.series_id)) = lower(trim(se.id)) AND trim(r.season) = ? GROUP BY se.id ORDER BY se.series_name`).all(season);
    return { success: true, files: rows.map(r => {
      const cls = s(r.allowed_classes).split(/[,;|]/)[0].trim() || s(r.series_name), type = /handicap/i.test(r.series_name) ? "Handicap" : "Scratch";
      return { id: s(r.spreadsheet_id) || s(r.id), name: `Overall Results ${cls} ${type} ${season}`, createdTime: r.last || "" };
    }) };
  }
  const where = folder === "processed" ? "status = 'processed'" : folder === "upload" ? "status IN ('pending', 'error')" : null;
  if (!where) return { success: false, error: "Error: Unknown folder: " + p.folder };
  return { success: true, files: db.prepare(`SELECT * FROM results_submissions WHERE ${where} ORDER BY id DESC LIMIT 1000`).all().map(entry) };
});

const subOf = (db, id) => db.prepare("SELECT * FROM results_submissions WHERE id = ?").get(Number(id));

const readFile = guard((p, { db, user }) => {
  read(db, user);
  const row = subOf(db, p.fileId || p.file);
  return row ? { success: true, content: parse(row) } : { success: false, error: "Error: File not found" };
});

const getResultsFile = guard((p, { db, user }) => {
  read(db, user);
  const row = subOf(db, p.fileId);
  if (!row) return { success: false, error: "Error: File not found" };
  const e = entry(row);
  return { success: true, fileId: e.id, name: e.name, description: e.description, updated: stamp(row), json: parse(row) };
});

const listErrorFiles = guard((p, { db, user }) => {
  read(db, user);
  return { success: true, files: db.prepare("SELECT * FROM results_submissions WHERE status = 'error' ORDER BY id DESC").all().map(entry) };
});

/** Back to pending; triggerResults then scores it. */
const requeueFile = guard((p, { db, user }) => {
  checkAccess(db, user, "results", "RaceResultsArchive", "w");
  const n = db.prepare("UPDATE results_submissions SET status = 'pending', error = NULL WHERE id = ? AND status = 'error'").run(Number(p.fileId)).changes;
  return n ? { success: true } : { success: false, error: "Error: File is not waiting for correction" };
});

/** The scheduler: scores every pending submission now. */
const triggerResults = guard((p, { db, user, config }) => {
  checkAccess(db, user, "results", "RaceResultsArchive", "w");
  const ids = db.prepare("SELECT id FROM results_submissions WHERE status = 'pending' ORDER BY id").all().map(r => r.id);
  let ok = 0, bad = 0;
  for (const id of ids) (require("./results").processSubmission(db, user, id, config).ok ? ok++ : bad++);
  return { success: true, processed: ok, failed: bad,
    message: ids.length ? `Processed ${ok} file(s)` + (bad ? `; ${bad} need correction.` : ".") : "No file ready to process." };
});

module.exports = { listFolder, readFile, getResultsFile, listErrorFiles, requeueFile, triggerResults };
