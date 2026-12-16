const test = require("node:test");
const assert = require("node:assert");
const { openDb } = require("../src/db");
const H = require("../src/handlers/matches");
const F = require("../src/facebook");

function seed() {
  const db = openDb(":memory:");
  db.prepare("INSERT INTO settings (key, value) VALUES ('season','2026-27')").run();
  db.prepare("INSERT INTO roles (role, label, rank, active) VALUES ('editor','Editor',2,1),('viewer','Viewer',1,1)").run();
  db.prepare("INSERT INTO role_perms (role, domain, codes) VALUES ('editor','racing','rwd'),('viewer','racing','r')").run();
  db.prepare("INSERT INTO racing_formats (format_id, name, scoring_system, active) VALUES ('MF','Match','lowpoint','TRUE')").run();
  db.prepare("INSERT INTO race_specs (spec_id, format_id, sequence, race_type, count, weight, config_json, active) VALUES ('RR1','MF',1,'round_robin',1,1,'{\"cycles\":1,\"win\":10,\"lose\":0}','TRUE')").run();
  db.prepare("INSERT INTO series (id, series_name, allowed_classes, format_id, entry_required, entry_type) VALUES ('MR1','Match Racing Cup','','MF','TRUE','Member')").run();
  for (const [id, n] of [["M1", "Ann Lee"], ["M2", "Bob Ray"], ["M3", "Cat Dow"]]) {
    db.prepare("INSERT INTO members (id, active, member_name) VALUES (?, 'TRUE', ?)").run(id, n);
    db.prepare("INSERT INTO series_entries (entry_id, series_id, member_id, status, season) VALUES (?, 'MR1', ?, 'Entered', '2026-27')").run("E" + id, id);
  }
  db.prepare("INSERT INTO events (hex_key, date, series_id, season, results) VALUES ('EV1','2026-01-10','MR1','2026-27',''),('EV2','2099-01-10','MR1','2026-27','')").run();
  return db;
}
const m = (db, no, a, b, winner, status = "completed") => db.prepare("INSERT INTO matches (match_id, series_id, season, stage, round, match_no, member_a, member_b, winner, status) VALUES (?,?,?,?,?,?,?,?,?,?)").run("MT" + no, "MR1", "2026-27", "RR", 1, no, a, b, winner, status);
const editor = { email: "e@x.y", role: "editor", name: "Ed" };

test("match racing: an unfinished series publishes Provisional places and series points, nothing final", () => {
  const db = seed();
  m(db, 1, "M1", "M2", "M1"); m(db, 2, "M1", "M3", "", "scheduled"); m(db, 3, "M2", "M3", "M2");
  const r = H.publishMatches({ seriesId: "MR1", season: "2026-27" }, { db, user: editor, config: {} });
  assert.equal(r.status, "success", JSON.stringify(r)); assert.equal(r.summary.status, "Provisional");
  assert.equal(db.prepare("SELECT count(*) n FROM match_results WHERE status='Provisional'").get().n, 3);
  assert.equal(db.prepare("SELECT series_points p FROM series_entries WHERE member_id='M1'").get().p, 10);
  assert.equal(db.prepare("SELECT series_winner w FROM series WHERE id='MR1'").get().w, null);
  assert.equal(db.prepare("SELECT results r FROM events WHERE hex_key='EV1'").get().r, "");
});

test("match racing: a finished round robin is Final: winner, runner-up, past events Processed, one Facebook post queued", () => {
  const db = seed(), config = { fbPageId: "1", fbPageToken: "t" };
  m(db, 1, "M1", "M2", "M1"); m(db, 2, "M1", "M3", "M1"); m(db, 3, "M2", "M3", "M2");
  const c = { db, user: editor, config };
  const r = H.publishMatches({ seriesId: "MR1", season: "2026-27" }, c);
  assert.equal(r.summary.status, "Final"); assert.deepEqual(r.summary.places.map(p => [p.place, p.name, p.points]), [[1, "Ann Lee", 20], [2, "Bob Ray", 10], [3, "Cat Dow", 0]]);
  const ser = db.prepare("SELECT * FROM series WHERE id='MR1'").get();
  assert.equal(ser.series_winner, "M1"); assert.equal(ser.runner_up, "M2"); assert.equal(ser.winner_points, "20");
  assert.equal(db.prepare("SELECT results r FROM events WHERE hex_key='EV1'").get().r, "Processed");
  assert.equal(db.prepare("SELECT results r FROM events WHERE hex_key='EV2'").get().r, "");   // a future event is left alone
  assert.deepEqual(r.summary.eventsProcessed, ["EV1"]);
  H.publishMatches({ seriesId: "MR1", season: "2026-27" }, c);   // again: replaced, not doubled
  assert.equal(db.prepare("SELECT count(*) n FROM match_results").get().n, 3);
  const q = db.prepare("SELECT * FROM post_queue").all();
  assert.equal(q.length, 1); assert.equal(q[0].spreadsheet_id, "series:MR1:2026-27"); assert.equal(q[0].status, "PENDING");
  const d = F.overallData(db, "MR1", "2026-27");
  assert.deepEqual(d.rows.map(x => [x.rank, x.name, x.net]), [[1, "Ann Lee", 20], [2, "Bob Ray", 10], [3, "Cat Dow", 0]]);
  assert.match(F.resultsSvg(d, F.clubInfo({})), />Ann Lee</);
});

test("match racing: bad input is reported, viewers cannot publish, no Facebook means no post", () => {
  const db = seed(); m(db, 1, "M1", "M2", "M3");   // winner did not sail
  const c = { db, user: editor, config: {} };
  assert.match(H.publishMatches({ seriesId: "MR1", season: "2026-27" }, c).message, /winner M3 did not sail/);
  assert.match(H.publishMatches({ seriesId: "NOPE", season: "2026-27" }, c).message, /not found/);
  assert.match(H.publishMatches({ seriesId: "MR1", season: "2026" }, c).message, /not in the form/);
  db.prepare("DELETE FROM matches").run();
  assert.match(H.publishMatches({ seriesId: "MR1", season: "2026-27" }, c).message, /No matches recorded/);
  assert.equal(H.publishMatches({ seriesId: "MR1", season: "2026-27" }, { ...c, user: { email: "v@x.y", role: "viewer" } }).status, "error");
  m(db, 1, "M1", "M2", "M1"); m(db, 2, "M1", "M3", "M1"); m(db, 3, "M2", "M3", "M2");
  H.publishMatches({ seriesId: "MR1", season: "2026-27" }, c);
  assert.equal(db.prepare("SELECT count(*) n FROM post_queue").get().n, 0);
});

test("facebook: the overall card of a fleet series shows each skipper's scores with drops marked", () => {
  const db = seed();
  const rows = [{ rank: 1, sail: "7", member: "Ann Lee", net: 3, scores: [1, 2, 5], drops: [false, false, true] }];
  const orig = require("../src/scoring/data").standings;
  require("../src/scoring/data").standings = () => ({ series: { name: "Fleet" }, season: "2026-27", rounds: [1, 2, 3], rows });
  try { const d = F.overallData(db, "NOFLEET", "2026-27"); assert.equal(d.races, 3); assert.deepEqual(d.rows[0].cells.map(c => [c.text, c.dropped]), [["1", false], ["2", false], ["5", true]]); }
  finally { require("../src/scoring/data").standings = orig; }
});
