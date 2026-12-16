const test = require("node:test"), assert = require("node:assert");
const Database = require("better-sqlite3"), fs = require("fs"), path = require("path");
const { generateSeasonFixtures, confirmSeasonFixtures } = require("../src/handlers/fixtures");
const mig = f => fs.readFileSync(path.join(__dirname, "../migrations", f), "utf8").replace(/INSERT INTO sheet_map[\s\S]*$/, "");

function setup(cfg = {}) {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE variables (name TEXT, position INTEGER, value TEXT);");
  db.exec("CREATE TABLE audit_log (_id INTEGER PRIMARY KEY, hex_code, timestamp, user_name, email, session_id, action, domain, sheet, detail, old_value, new_value, success)");
  db.exec(mig("004_events.sql")); db.exec(mig("012_arya.sql")); db.exec(mig("013_fixtures.sql"));
  db.exec(`CREATE TABLE series (id TEXT PRIMARY KEY, series_name TEXT, allowed_classes TEXT, week_of_month TEXT, time TEXT);
    INSERT INTO series VALUES ('S1','SOL Scratch','SOL','2,4','AM'), ('S2','NoWeek','SOL','','AM');`);
  for (const [k, v] of Object.entries({ currentSeason: "2026-27", currentSeasonStart: "2026-12-01", currentSeasonEnd: "2027-02-28", sailingMonths: "December, January, February" }))
    db.prepare("INSERT INTO settings VALUES (?,?)").run(k, v);
  const calls = [];
  return { db, calls, user: { email: "a@b.c" }, config: { msrApiKey: "k", msrClubId: 54, ...cfg },
    fetch: async (url, o) => { calls.push(JSON.parse(o.body)); return { status: 201, json: async () => ({ event_id: 100 + calls.length, status: "published" }) }; } };
}

test("generates two slots per Saturday; series fill their slot, others are Social", () => {
  const c = setup(), r = generateSeasonFixtures({}, c);
  assert.equal(r.success, true); assert.equal(r.status, "draft");
  assert.equal(r.eventsCreated, r.competitionEvents + r.socialEvents);
  const rows = c.db.prepare("SELECT * FROM events ORDER BY date, start").all();
  assert.ok(rows.every(e => new Date(e.date + "T00:00:00").getDay() === 6));
  assert.equal(rows.length, 2 * new Set(rows.map(e => e.date)).size);
  const comp = rows.filter(e => e.event_type === "Competition");
  assert.ok(comp.length > 0 && comp.every(e => e.class === "SOL" && e.regatta_type === "Scratch" && e.start === "11:00"));
  assert.ok(comp.every(e => [2, 4].includes(Math.ceil(+e.date.slice(8) / 7))));
  assert.equal(generateSeasonFixtures({}, c).exists, true);   // second run is refused
  assert.equal(c.calls.length, 0);                              // nothing sent to ARYA before confirm
});

test("confirm sends competition events only, then marks the season confirmed", async () => {
  const c = setup(); const g = generateSeasonFixtures({}, c);
  const r = await confirmSeasonFixtures({}, c);
  assert.equal(r.status, "confirmed"); assert.equal(r.pushed, g.competitionEvents); assert.equal(r.skipped, g.socialEvents);
  assert.equal(c.calls.length, g.competitionEvents);
  assert.ok(c.calls.every(x => x.class_id === 11 && x.event_type_id === 1));
  assert.equal(c.db.prepare("SELECT status FROM fixture_batches").get().status, "confirmed");
  assert.equal(c.db.prepare("SELECT count(*) n FROM audit_log WHERE action = 'arya' AND success = 'Success'").get().n, g.competitionEvents);
});
