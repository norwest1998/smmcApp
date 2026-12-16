// Sheet-shaped access to SQLite: maps a (domain, sheet) pair and its Sheet headers to a table and columns (via sheet_map),
// so the gateway can answer Home with the same row objects the Sheet gave.
const { textDate, DATE_COLUMN } = require("./import/convert");

const BOOLEAN_COLS = new Set(["users.active", "users.must_change", "roles.active", "sheet_rules.deny"]);
const DENY_SHEETS = ["apps|Tokens", "audit|Users", "users|Users"];
const cache = new WeakMap();

function meta(db) {
  if (cache.has(db)) return cache.get(db);
  const sheets = new Map();
  for (const r of db.prepare("SELECT * FROM sheet_map ORDER BY domain, sheet, position").all()) {
    const k = r.domain + "|" + r.sheet;
    if (!sheets.has(k)) sheets.set(k, { domain: r.domain, sheet: r.sheet, tables: new Set(), cols: [] });
    const s = sheets.get(k);
    s.tables.add(r.table_name);
    s.cols.push({ header: r.header, column: r.column_name, table: r.table_name, key: !!r.is_key });
  }
  const types = {};
  const typeOf = (t, c) => (types[t] ||= Object.fromEntries(db.prepare(`PRAGMA table_info("${t}")`).all().map(x => [x.name, x.type])))[c];
  const m = { sheets, typeOf };
  cache.set(db, m);
  return m;
}

function sheetInfo(db, domain, sheet) {
  const m = meta(db);
  if (!sheet) sheet = [...m.sheets.values()].find(s => s.domain === domain)?.sheet;
  const s = m.sheets.get(domain + "|" + sheet);
  if (!s) throw new Error(`Unknown sheet: ${domain}/${sheet}`);
  if (s.tables.size > 1) throw new Error(`${domain}/${sheet} is not available yet in smmcApp`);
  const table = [...s.tables][0];
  const cols = s.cols.map(c => ({ ...c, type: m.typeOf(table, c.column) || "TEXT" }));
  return { domain, sheet, table, cols, key: cols.find(c => c.key) };
}

/** SQLite value to what the Sheet showed Home. */
function out(info, c, v) {
  if (v === null || v === undefined) return "";
  if (BOOLEAN_COLS.has(info.table + "." + c.column)) return v ? "TRUE" : "FALSE";
  return v;
}

/** What Home sent to the value stored in SQLite. */
function into(info, c, v) {
  if (v === null || v === undefined || v === "") return null;
  if (BOOLEAN_COLS.has(info.table + "." + c.column)) return /^(true|1|yes)$/i.test(String(v)) ? 1 : 0;
  if (c.type === "INTEGER" || c.type === "REAL") { const n = Number(v); return Number.isFinite(n) ? n : String(v); }
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v === "object") return JSON.stringify(v);
  const s = String(v);
  return DATE_COLUMN.test(c.column) ? textDate(s) : s;
}

function rows(db, info) {
  const sel = info.cols.map(c => `"${c.column}"`).join(", ");
  return db.prepare(`SELECT ${sel} FROM "${info.table}" ORDER BY rowid`).all()
    .map(r => Object.fromEntries(info.cols.map(c => [c.header, out(info, c, r[c.column])])))
    .filter(o => Object.values(o).some(v => v !== ""));
}

function registry(db) {
  const byDomain = {};
  for (const s of meta(db).sheets.values()) {
    const d = (byDomain[s.domain] ||= { spreadsheetId: "", defaultSheet: s.sheet, sheets: {} });
    const hs = s.cols.map(c => c.header);
    d.sheets[s.sheet] = { key: (s.cols.find(c => c.key) || s.cols[0]).header, headerRow: 1, headers: hs };
  }
  return Object.entries(byDomain).map(([k, v]) => ({ [k]: v }));
}

module.exports = { meta, sheetInfo, rows, out, into, registry, DENY_SHEETS };
