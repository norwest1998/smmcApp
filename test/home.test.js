const test = require("node:test");
const assert = require("node:assert");
const { openDb } = require("../src/db");
const { createApp } = require("../src/app");
const { signToken } = require("../src/auth");
const home = require("../src/handlers/home");

function seed() {
  const db = openDb(":memory:");
  const m = db.prepare("INSERT INTO members (id, active, member_name, membership, paid_up, whatsapp, committee) VALUES (?,?,?,?,?,?,?)");
  m.run("M1", "TRUE", "Bob", "Full", "TRUE", "TRUE", "FALSE"); m.run("M2", "TRUE", "Ann", "Affiliate", "FALSE", "FALSE", "TRUE"); m.run("M3", "FALSE", "Cy", "Full", "TRUE", "", "");
  db.prepare("INSERT INTO class_members (boat_id, active, member, class, sail_no, gh, gh_hcap) VALUES ('B1','TRUE','Bob','RG65','12','TRUE','0.9'),('B2','FALSE','Ann','DF95','7','FALSE','')").run();
  db.prepare("INSERT INTO applications (row_id, status, timestamp, first_name, surname, votes_for) VALUES ('A1','Processed','2026-10-03','Di','Eve',3),('A2','Pending','2026-11-05','Fay','Gus',1)").run();
  db.prepare("INSERT INTO avg_score_requests (request_id, member_name, member_email, status, rejected_reason) VALUES ('R1','Bob','b@x.y','APPROVED','')").run();
  db.prepare("INSERT INTO events (hex_key, date, start, class, regatta_type, results, event_name, series_id) VALUES ('E1','2026-11-01','10:00','RG65','Club','Processed','RG65 Club','S1'),('E2','2026-12-01','10:00','RG65','Club','Processed','RG65 Club','S1'),('E3','2027-01-01','10:00','RG65','Club','Processed','Future','S1')").run();
  const r = db.prepare("INSERT INTO rounds (event_id, series_id, season, round_no, class, race_date) VALUES ('E2','S1','2026-27',2,'RG65','2026-12-01')").run().lastInsertRowid;
  const k = db.prepare("INSERT INTO races (round_id, race_no) VALUES (?,1)").run(r).lastInsertRowid;
  db.prepare("INSERT INTO results (race_id, boat_id, sail_no, member_name, position, points) VALUES (?,?,?,?,?,?),(?,?,?,?,?,?)").run(k, "B2", "7", "Ann", 2, 2, k, "B1", "12", "Bob", 1, 1);
  return db;
}

test("home data lists, stats and latest results", () => {
  const db = seed(), now = new Date(2026, 11, 15, 9, 5);
  assert.deepEqual(home.membersList(db).members.map(x => [x.name, x.active, x.committee]), [["Ann", true, true], ["Bob", true, false], ["Cy", false, false]]);
  const b = home.boatsList(db).boats; assert.equal(b[0].ghHcap, "0.9"); assert.equal(b[1].ghHcap, null); assert.equal(b[1].active, false);
  const a = home.applicationsList(db).applications; assert.equal(a[0].timestamp, "3 Oct 2026"); assert.equal(a[1].votesFor, 1);
  assert.equal(home.reqList(db).requests[0].email, undefined);   // public list: no email addresses
  const st = home.membershipStats(db, now);
  assert.equal(st.topics.members.total, 3); assert.equal(st.topics.applications.sub, "1 in progress"); assert.equal(st.topics.boats.total, 1);
  assert.deepEqual(st.topics.financial, { total: "50%", sub: "1 of 2 fees up-to-date", breakdown: [{ name: "Paid Up", count: 1 }, { name: "Not Paid", count: 1 }] });
  assert.equal(st.updatedAt, "15 Dec 2026 09:05");
  const lr = home.latestResults(db, now);
  assert.equal(lr.ok, true); assert.equal(lr.event.roundLabel, "Round 2"); assert.equal(lr.event.racedOn, "1 Dec 2026"); assert.equal(lr.event.seriesId, "S1");
  assert.deepEqual(lr.results.map(x => [x.pos, x.sailor, x.sailNo]), [[1, "Bob", "12 • RG65"], [2, "Ann", "7 • RG65"]]);
  assert.equal(home.latestResults(openDb(":memory:")).ok, false);
});

test("/homedata is public; clearCache needs the key on /homedata and an admin on the gateway", async () => {
  const db = seed();
  db.prepare("INSERT INTO roles (role, label, rank, active) VALUES ('admin','Admin',4,1),('viewer','Viewer',1,1)").run();
  db.prepare("INSERT INTO users (email, role, active) VALUES ('a@x.y','admin',1),('v@x.y','viewer',1)").run();
  const config = { allowedOrigins: [], tokenSecret: "s", internalKey: "k", standalone: true };
  const server = createApp({ db, config }).listen(0); await new Promise(r => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`, get = q => fetch(base + "/homedata?" + q).then(r => r.json());
  const gw = body => fetch(base + "/gateway", { method: "POST", body: JSON.stringify(body) }).then(r => r.json());
  try {
    const d = await get("action=bootstrap");
    assert.equal(d.members.length, 3); assert.equal(d.latestResults.ok, true); assert.ok(d.stats.topics);
    assert.equal((await get("action=membersList")).members.length, 3);
    assert.equal((await get("action=clearCache&key=bad")).error, "Forbidden");
    assert.equal((await get("action=clearCache&key=k")).success, true);
    assert.match((await get("action=nope")).error, /Unknown request/);
    const tok = e => signToken({ email: e, role: "x", exp: Date.now() + 60000 }, "s");
    assert.equal((await gw({ action: "clearCache", token: tok("a@x.y") })).success, true);
    assert.equal((await gw({ action: "clearCache", token: tok("v@x.y") })).error, "Forbidden");
  } finally { server.close(); }
});

test("getVersionInfo: editors and above only, changelog parsed", () => {
  const db = openDb(":memory:"), { getVersionInfo, parseChangelog } = require("../src/handlers/version");
  db.prepare("INSERT INTO roles (role, label, rank, active) VALUES ('viewer','Viewer',1,1),('editor','Editor',3,1),('admin','Admin',4,1)").run();
  assert.equal(getVersionInfo({}, { db, user: { role: "viewer" } }).error, "Forbidden");
  const r = getVersionInfo({}, { db, user: { role: "editor" } });
  assert.equal(r.success, true); assert.match(r.version, /^\d+\.\d+\.\d+$/); assert.ok(r.engine); assert.ok(r.changelog[0].changes.length);
  assert.deepEqual(parseChangelog("## 1.0.0 (2026-01-01)\n- `a` b\n## 0.9\n- c"), [{ version: "1.0.0", date: "2026-01-01", changes: ["a b"] }, { version: "0.9", date: "", changes: ["c"] }]);
});

test("?ss= discovery: Overall Results and round tabs from stored rounds", () => {
  const R = require("../src/handlers/results"), db = openDb(":memory:");
  db.prepare("INSERT INTO settings (key, value) VALUES ('season', '2026-27')").run();
  db.prepare("INSERT INTO racing_formats (format_id, name, scoring_system, discards_rule, active) VALUES ('F1','Std','lowpoint','','TRUE')").run();
  db.prepare("INSERT INTO race_specs (spec_id, format_id, sequence, race_type, count, weight, active) VALUES ('S1','F1',1,'scratch',1,1,'TRUE')").run();
  db.prepare("INSERT INTO series (id, series_name, allowed_classes, format_id, entry_required, entry_type, roster_mode, spreadsheet_id) VALUES ('SER1','Test Series','Soling','F1','FALSE','boat','Class','SHEETID123')").run();
  const entries = ["A", "B", "C"].map((m, i) => ({ boatId: "B" + (i + 1), sailNo: String(5 + i), member: m, className: "Soling" }));
  entries.forEach(e => db.prepare("INSERT INTO class_members (boat_id, active, member, class, sail_no) VALUES (?, 'TRUE', ?, 'Soling', ?)").run(e.boatId, e.member, e.sailNo));
  db.prepare("INSERT INTO roles (role, label, rank, active) VALUES ('editor','Editor',2,1)").run();
  db.prepare("INSERT INTO role_perms (role, domain, codes) VALUES ('editor','results','rw')").run();
  const rd = (id, no, date, order) => ({ eventID: id, roundNo: no, regattaDate: date, season: "2026-27", seriesId: "SER1", competitorCount: 3, entries, races: order.map(positions => ({ positions })) });
  const ctx = { db, user: { email: "e@x.y", role: "editor" } };
  assert.equal(R.saveResultsFile({ rawData: rd("E1", 1, "03/10/2026", [["B1", "B2", "B3"]]) }, ctx).ok, true);
  assert.equal(R.saveResultsFile({ rawData: rd("E2", 2, "10/10/2026", [["B2", "B1", "B3"], ["B2", "B1", "B3"]]) }, ctx).ok, true);
  const cfg = { internalKey: "k" };
  assert.deepEqual(home.homeData(db, cfg, { ss: "SHEETID123" }).sheets.map(x => x.name), ["Overall Results", "Round 1", "Round 2"]);
  const o = home.homeData(db, cfg, { ss: "SHEETID123", sheet: "Overall Results" });
  assert.deepEqual(o.headers, ["Pos", "Member Name", "Sail #", "R1", "R2", "Total", "Drop", "ATT"]);
  assert.deepEqual(o.rows.map(r => [r[0], r[1]]), [[1, "B"], [2, "A"], [3, "C"]]);
  const r2 = home.homeData(db, cfg, { ss: "SER1", sheet: "Round 2" });
  assert.deepEqual(r2.rows.map(r => r[1]), ["B", "A", "C"]); assert.deepEqual(r2.headers.slice(3), ["R1", "R2", "Result"]);
  assert.equal(home.homeData(db, cfg, { ss: "nope1" }).error, "Not permitted");
  assert.match(home.homeData(db, cfg, { ss: "SHEETID123", sheet: "Round 9" }).error, /not found/);
});

test("results management: folders, error files, fix, requeue and trigger come from results_submissions", () => {
  const F = require("../src/handlers/files"), R = require("../src/handlers/results"), db = openDb(":memory:");
  db.prepare("INSERT INTO settings (key, value) VALUES ('season', '2026-27')").run();
  db.prepare("INSERT INTO racing_formats (format_id, name, scoring_system, discards_rule, active) VALUES ('F1','Std','lowpoint','','TRUE')").run();
  db.prepare("INSERT INTO race_specs (spec_id, format_id, sequence, race_type, count, weight, active) VALUES ('S1','F1',1,'scratch',1,1,'TRUE')").run();
  db.prepare("INSERT INTO series (id, series_name, allowed_classes, format_id, entry_required, entry_type, roster_mode) VALUES ('SER1','Test Series','Soling','F1','FALSE','boat','Class')").run();
  const entries = ["A", "B", "C"].map((m, i) => ({ boatId: "B" + (i + 1), sailNo: String(5 + i), member: m, className: "Soling" }));
  entries.forEach(e => db.prepare("INSERT INTO class_members (boat_id, active, member, class, sail_no) VALUES (?, 'TRUE', ?, 'Soling', ?)").run(e.boatId, e.member, e.sailNo));
  db.prepare("INSERT INTO roles (role, label, rank, active) VALUES ('editor','Editor',2,1),('viewer','Viewer',1,1)").run();
  db.prepare("INSERT INTO role_perms (role, domain, codes) VALUES ('editor','results','rw'),('viewer','results','r')").run();
  const ctx = { db, user: { email: "e@x.y", role: "editor" } }, view = { db, user: { email: "v@x.y", role: "viewer" } };
  const good = { eventID: "AB12CD34", roundNo: 1, regattaDate: "03/10/2026", regattaName: "Soling Club", season: "2026-27", seriesId: "SER1", competitorCount: 3, entries, races: [{ positions: ["B1", "B2", "B3"] }] };
  assert.equal(R.saveResultsFile({ rawData: good }, ctx).ok, true);
  const bad = { ...good, eventID: "EE000001", roundNo: 2, entries: [{ ...entries[0], sailNo: "99" }, entries[1], entries[2]] };
  const r = R.saveResultsFile({ rawData: bad }, ctx); assert.equal(r.ok, false);
  const errs = F.listErrorFiles({}, view).files; assert.equal(errs.length, 1); assert.match(errs[0].description, /sail 99/);
  const processed = F.listFolder({ folder: "processed" }, view).files;
  assert.equal(processed.length, 1); assert.equal(processed[0].name, "2026-10-03 Soling Club Rd1 [AB12CD34].json");
  assert.equal(F.listFolder({ folder: "upload" }, view).files.length, 1);                      // error files stay in upload, as before
  assert.deepEqual(F.listFolder({ folder: "overall" }, view).files.map(f => f.name), ["Overall Results Soling Scratch 2026-27"]);
  const f = F.getResultsFile({ fileId: errs[0].id }, view); assert.equal(f.json.eventID, "EE000001");
  assert.equal(F.readFile({ fileId: errs[0].id }, view).content.roundNo, 2);
  // a failed fix leaves the file as it was, so the editor's stamp stays valid
  assert.equal(R.saveResultsFile({ fileId: errs[0].id, expectedUpdated: f.updated, rawData: bad }, ctx).ok, false);
  assert.equal(F.getResultsFile({ fileId: errs[0].id }, view).updated, f.updated);
  assert.match(R.saveResultsFile({ fileId: errs[0].id, expectedUpdated: "stale", rawData: bad }, ctx).error, /changed by someone/);
  const fixed = { ...bad, entries };
  assert.equal(R.saveResultsFile({ fileId: errs[0].id, expectedUpdated: f.updated, rawData: fixed }, ctx).ok, true);
  assert.equal(F.listErrorFiles({}, view).files.length, 0); assert.equal(db.prepare("SELECT count(*) n FROM results_submissions").get().n, 2);
  // requeue then trigger
  db.prepare("UPDATE results_submissions SET status='error', error='x' WHERE id=?").run(errs[0].id);
  assert.equal(F.requeueFile({ fileId: errs[0].id }, view).success, false);                    // viewers cannot
  assert.equal(F.requeueFile({ fileId: errs[0].id }, ctx).success, true);
  assert.equal(F.triggerResults({}, ctx).message, "Processed 1 file(s).");
  assert.equal(F.triggerResults({}, ctx).message, "No file ready to process.");
  // forwarded the way Home calls them
  const fw = require("../src/handlers/forward");
  return Promise.all([fw({ target: "fileGateway", body: { action: "listErrorFiles" } }, view), fw({ target: "resultsScheduler", body: { action: "triggerResults" } }, ctx)]).then(([a, b]) => {
    assert.equal(a.success, true); assert.equal(b.success, true);
    assert.equal(Object.keys(require("../src/handlers")).includes("processSubmission"), false);
  });
});

test("weekend events: next weekend only, rescheduled duplicate dropped, time prefix removed", () => {
  const rows = [
    { hex_key: "a", date: "2026-12-19", start: "14:00", class: "Soling", event_name: "Soling Scratch", results: "Rescheduled" },
    { hex_key: "b", date: "2026-12-19", start: "14:00", class: "Soling", event_name: "14:00 - 16:00 Soling Scratch Rd 5", results: "Not Started" },
    { hex_key: "c", date: "2026-12-22", start: "17:00", class: "Twilight", event_name: "Tuesday", results: "" },
    { hex_key: "d", date: "2026-12-26", start: "11:00", class: "Social", event_name: "Next week", results: "" },
  ];
  const db = { prepare: sql => ({ all: () => rows, get: () => undefined }) };
  const out = require("../src/handlers/home").weekendEvents(db, new Date("2026-12-16T09:00:00Z"));
  assert.deepEqual(out.days.map(d => d.date), ["2026-12-19"]);
  assert.deepEqual(out.days[0].events.map(e => e.name), ["Soling Scratch Rd 5"]);
});

test("notices: only current, unfinished notices, with links split", () => {
  const rows = [
    { topic: "Current", note: "Hi", publish_date: "2026-12-16", publish_days: "21", status: "Active", links: "Results|https://example.org/r" },
    { topic: "Expired", publish_date: "2026-12-07", publish_days: "7", status: "Active" },
    { topic: "Future", publish_date: "2026-12-30", publish_days: "", status: "Active" },
  ];
  const db = { prepare: () => ({ all: () => rows }) };
  const out = require("../src/handlers/home").notices(db, new Date("2026-12-16T09:00:00Z"));
  assert.deepEqual(out.values.map(n => n.title), ["Current"]);
  assert.equal(out.values[0].expires, "2027-01-05");
  assert.deepEqual(out.values[0].links, [{ label: "Results", url: "https://example.org/r" }]);
});
