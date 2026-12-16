const test = require("node:test"), assert = require("node:assert");
const Database = require("better-sqlite3"), fs = require("fs"), path = require("path");
const { exportToCalendar, buildEvent } = require("../src/handlers/calendarSync");

function setup() {
  const db = new Database(":memory:");
  db.exec(fs.readFileSync(path.join(__dirname, "../migrations/004_events.sql"), "utf8").replace(/INSERT INTO sheet_map[\s\S]*$/, ""));
  db.exec(fs.readFileSync(path.join(__dirname, "../migrations/012_arya.sql"), "utf8"));
  db.prepare("INSERT INTO events (hex_key,date,start,finish,class,regatta_type,event_type,round_no) VALUES ('h1','2027-02-13','09:30','13:00','SOL','SCR','Club Racing','3')").run();
  const calls = [];
  const gcal = { findOrCreateCalendar: async n => { calls.push(["cal", n]); return "cid"; }, insertEvent: async (c, e) => { calls.push(["ev", e]); } };
  return { db, gcal, calls, config: {} };
}
test("export creates the event once and records the calendar", async () => {
  const c = setup();
  assert.deepEqual(await exportToCalendar({ hexKey: "h1" }, c), { success: true, count: 1, calendar: "Regattas - SOL" });
  assert.equal(c.db.prepare("SELECT calendar_synced FROM events").get().calendar_synced, "Regattas - SOL");
  assert.equal((await exportToCalendar({ hexKey: "h1" }, c)).count, 0);   // already synced
  assert.equal(c.calls.filter(x => x[0] === "ev").length, 1);
});
test("event shape", () => {
  const e = buildEvent({ hex_key: "h1", date: "2027-02-13", start: "09:30", finish: "13:00", class: "SOL", regatta_type: "SCR", round_no: "3" });
  assert.equal(e.summary, "SOL SCR (Round 3)"); assert.equal(e.start.dateTime, "2027-02-13T09:30:00");
});
