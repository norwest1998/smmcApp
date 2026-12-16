const test = require("node:test");
const assert = require("node:assert");
const { openDb } = require("../src/db");
const S = require("../src/handlers/seriesRegistration");

const future = n => { const d = new Date(Date.now() + n * 864e5); return d.toISOString().slice(0, 10); };
function seed(extra = {}) {
  const db = openDb(":memory:");
  const y = new Date().getMonth() >= 6 ? new Date().getFullYear() : new Date().getFullYear() - 1;
  db.prepare("INSERT INTO settings (key, value) VALUES ('season', ?)").run(`${y}-${String(y + 1).slice(2)}`);
  db.prepare("INSERT INTO members (id, active, member_name, email) VALUES ('M1','TRUE','Ann Lee','ann@x.y'),('M2','TRUE','Bob Ray','bob@x.y')").run();
  db.prepare("INSERT INTO classes (class_id, class_name) VALUES ('C1','Soling'),('C2','Footy')").run();
  db.prepare("INSERT INTO racing_formats (format_id, name, allowed_class_ids, active) VALUES ('F1','Std','C1','TRUE')").run();
  db.prepare("INSERT INTO class_members (boat_id, active, member, class, sail_no, handicap, gh_hcap) VALUES ('B1','TRUE','Ann Lee','Soling','7','0.9','1.0'),('B2','TRUE','Ann Lee','Soling','8','0.8',''),('B3','TRUE','Ann Lee','Footy','9','','1.1'),('B4','FALSE','Ann Lee','Soling','10','1',''),('B5','TRUE','Bob Ray','Soling','11','0.7','')").run();
  db.prepare("INSERT INTO series (id, series_name, allowed_classes, format_id, entry_required, entry_type, reg_status, reg_close_after_race, min_entries) VALUES ('S1','Soling Champs','Soling','F1','TRUE','Boat','Open','2',4),('S2','Member Cup','Soling','F1','TRUE','Member','Open','3',0),('S3','No entry','Soling','F1','FALSE','Boat','Open','3',0),('S4','Gone','Soling','F1','TRUE','Boat','Cancelled','3',0)").run();
  for (const [k, d] of Object.entries({ e1: future(10), e2: future(17), e3: future(24) })) db.prepare("INSERT INTO events (hex_key, date, series_id) VALUES (?,?,'S1'),(?,?,'S2')").run(k + "a", d, k + "b", d);
  return db;
}
const ann = { email: "ann@x.y", role: "viewer", name: "Ann Lee" }, bob = { email: "bob@x.y", role: "viewer", name: "Bob Ray" };

test("series registration: overview lists entry-required series with only the member's eligible boats and entries", () => {
  const db = seed(), r = S.seriesOverview({}, { db, user: ann });
  assert.deepEqual(r.values.map(v => v.id), ["S1", "S2"]);
  const s1 = r.values[0];
  assert.equal(s1.open, true); assert.equal(s1.type, "By boat"); assert.equal(s1.class, "Soling"); assert.equal(s1.minEntries, 4); assert.equal(s1.closeAfterRace, 2);
  assert.deepEqual(s1.boats.map(b => b.boatId), ["B1", "B2"]);   // not the Footy or inactive boat, not Bob's
  assert.ok(s1.closesOn.startsWith(future(17)));
  assert.deepEqual(S.seriesOverview({}, { db, user: { email: "nobody@x.y", name: "" } }).values[0].boats, []);
});

test("series registration: entering freezes the starting handicap, blocks duplicates and a second boat in a member series", () => {
  const db = seed(), c = { db, user: ann };
  const a = S.registerSeries({ regattaId: "S1", boatId: "B1" }, c);
  assert.equal(a.status, "Entered"); assert.match(a.entryId, /^SE-[0-9A-F]{8}$/);
  const row = db.prepare("SELECT * FROM series_entries WHERE entry_id = ?").get(a.entryId);
  assert.equal(row.starting_handicap, 0.9); assert.equal(row.current_handicap, 0.9); assert.equal(row.member_id, "M1");
  assert.match(S.registerSeries({ regattaId: "S1", boatId: "B1" }, c).error, /already entered/);
  assert.equal(S.registerSeries({ regattaId: "S1", boatId: "B2" }, c).success, true);   // by-boat series: a second boat is fine
  assert.equal(S.registerSeries({ regattaId: "S2", boatId: "B1" }, c).success, true);
  assert.match(S.registerSeries({ regattaId: "S2", boatId: "B2" }, c).error, /another boat/);
  assert.match(S.registerSeries({ regattaId: "S1", boatId: "B5" }, c).error, /not an active boat registered to you/);
  assert.match(S.registerSeries({ regattaId: "S1", boatId: "B3" }, c).error, /not eligible/);
  assert.match(S.registerSeries({ regattaId: "S3", boatId: "B1" }, c).error, /does not require entry/);
  assert.match(S.registerSeries({ regattaId: "NOPE", boatId: "B1" }, c).error, /Unknown series/);
  assert.match(S.registerSeries({ regattaId: "S1", boatId: "B1" }, { db, user: { email: "none@x.y", name: "" } }).error, /No member record/);
  assert.equal(S.seriesOverview({}, c).values[0].entryCount, 2);
});

test("series registration: withdraw is own entries only, can re-enter, and registration closes after race N", () => {
  const db = seed(), c = { db, user: ann };
  const id = S.registerSeries({ regattaId: "S1", boatId: "B1" }, c).entryId;
  assert.match(S.withdrawSeries({ entryId: id }, { db, user: bob }).error, /Entry not found/);
  assert.equal(S.withdrawSeries({ entryId: id }, c).status, "Withdrawn");
  assert.equal(S.withdrawSeries({ entryId: id }, c).status, "Withdrawn");   // again is fine
  const again = S.registerSeries({ regattaId: "S1", boatId: "B1" }, c);
  assert.equal(again.entryId, id); assert.equal(db.prepare("SELECT status FROM series_entries WHERE entry_id=?").get(id).status, "Entered");
  db.prepare("UPDATE events SET date = '2020-01-01' WHERE series_id = 'S1'").run();   // the events are long past: closed
  db.prepare("UPDATE events SET date = ? WHERE hex_key IN ('e1a','e2a')").run(future(-3));
  assert.match(S.registerSeries({ regattaId: "S1", boatId: "B2" }, c).error, /closed/);
  assert.match(S.withdrawSeries({ entryId: id }, c).error, /closed/);
  db.prepare("UPDATE series SET reg_status = 'Closed' WHERE id = 'S2'").run();
  assert.match(S.registerSeries({ regattaId: "S2", boatId: "B1" }, c).error, /closed/);
});

test("series registration: a results-created entry with no season is claimed by the member who enters", () => {
  const db = seed();
  db.prepare("INSERT INTO series_entries (entry_id, series_id, boat_id, status, season) VALUES ('SE-OLD','S1','B1','','')").run();
  const r = S.registerSeries({ regattaId: "S1", boatId: "B1" }, { db, user: ann });
  assert.equal(r.entryId, "SE-OLD");
  const row = db.prepare("SELECT * FROM series_entries WHERE entry_id='SE-OLD'").get();
  assert.equal(row.status, "Entered"); assert.equal(row.member_id, "M1"); assert.equal(row.starting_handicap, 0.9); assert.ok(row.season);
});
