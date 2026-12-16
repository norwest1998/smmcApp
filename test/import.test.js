const test = require("node:test");
const assert = require("node:assert");
const { openDb } = require("../src/db");
const { convert } = require("../src/import/convert");
const { PHASES, createLocator, importPhase } = require("../src/import/load");

const cell = v => {
  if (v === "" || v === null) return {};
  const key = typeof v === "number" ? "numberValue" : typeof v === "boolean" ? "boolValue" : "stringValue";
  return { effectiveValue: { [key]: v }, formattedValue: String(v) };
};
const grid = rows => rows.map(r => r.map(cell));
const registryHead = ["Domain", "Sheet", "SpreadsheetId", "Header Row"];

/** A fake set of spreadsheets built from the database's own sheet_map: headers only unless rows are given. */
function fake(db, data = {}) {
  const map = db.prepare("SELECT * FROM sheet_map ORDER BY position").all();
  const headers = sheet => map.filter(m => m.sheet === sheet).map(m => m.header);
  const registry = [registryHead, ...[...new Set(map.map(m => `${m.domain}/${m.sheet}`))]
    .map(k => [...k.split("/"), "file", 1])];
  return async (_id, sheet) => grid(sheet === "SchemaRegistry" ? registry : data[sheet] || [headers(sheet)]);
}
const env = Object.fromEntries(["CONFIG", "LOGS", "ELECTIONS", "EMAIL_TEMPLATES", "WEATHER", "RESULTS_ARCHIVE"]
  .map(n => [`${n}_SPREADSHEET_ID`, "file"]));
const run = async (db, phase, data, opts) => {
  const fetchGrid = fake(db, data);
  return importPhase(db, phase, { fetchGrid, locate: await createLocator(fetchGrid, env), ...opts });
};

test("converts dates, keys and booleans", () => {
  const date = { effectiveValue: { numberValue: 46371 }, effectiveFormat: { numberFormat: { type: "DATE" } } };
  assert.equal(convert(date, "date", "TEXT"), "2026-12-15");
  assert.equal(convert({ effectiveValue: { numberValue: 24231200 }, formattedValue: "2.42E+07" }, "hex_key", "TEXT"), "24231200");
  assert.equal(convert(cell("01/07/2027"), "term_start_date", "TEXT"), "2027-07-01");
  assert.equal(convert(cell(true), "active", "TEXT"), "TRUE");
  assert.equal(convert(cell("FALSE"), "active", "INTEGER"), 0);
});

test("every phase imports from sheets with only headers", async () => {
  const db = openDb(":memory:");
  for (let p = 0; p < PHASES.length; p++) assert.equal((await run(db, p)).saved, true, `phase ${p}`);
});

test("a duplicate key rolls the phase back unless skipBad", async () => {
  const db = openDb(":memory:");
  const head = db.prepare("SELECT header FROM sheet_map WHERE table_name = 'members' ORDER BY position").all().map(r => r.header);
  const member = id => head.map(h => (h === "ID" ? id : ""));
  const data = { Members: [head, member(36), member(36)] };

  const first = await run(db, 1, data);
  assert.equal(first.saved, false);
  assert.match(first.bad[0], /members: Sheet row 3/);
  assert.equal(db.prepare("SELECT count(*) n FROM members").get().n, 0);

  await run(db, 1, data, { skipBad: true });
  await run(db, 1, data, { skipBad: true });    // re-running replaces, it does not append
  assert.equal(db.prepare("SELECT count(*) n FROM members").get().n, 1);
});

test("splits the results archive", async () => {
  const db = openDb(":memory:");
  const head = db.prepare("SELECT header FROM sheet_map WHERE sheet = 'RaceResultsArchive'").all().map(r => r.header);
  const row = o => head.map(h => o[h] ?? "");
  const base = { EventID: "A1", BoatID: "10", SeriesRound: 1 };
  const data = {
    RaceResultsArchive: [head,
      row({ ...base, RaceNo: 1, RacePos: 1, RacePoints: 7, TotalPoints: 7, CumulativePoints: 7 }),
      row({ ...base, RaceNo: 2, RacePos: "DNS", RacePoints: 0, TotalPoints: 0, CumulativePoints: 0 })],
  };
  const report = await run(db, 7, data);
  assert.equal(report.saved, true, report.bad.join());
  assert.equal(db.prepare("SELECT status FROM results WHERE position IS NULL").get().status, "DNS");
  assert.equal(db.prepare("SELECT total_points FROM series_scores").get().total_points, 7);
});

test("will not overwrite a phase that is live in Express", async () => {
  const db = openDb(":memory:");
  db.prepare("INSERT INTO routes (action, phase) VALUES ('read', 1)").run();
  await assert.rejects(run(db, 1), /live in Express/);
});
