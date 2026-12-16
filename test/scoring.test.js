const test = require("node:test");
const assert = require("node:assert");
const { openDb } = require("../src/db");
const E = require("../src/scoring/engine");
const D = require("../src/scoring/data");
const R = require("../src/handlers/results");
const forward = require("../src/handlers/forward");
const { createApp } = require("../src/app");

const fmt = (rule = "", system = "lowpoint") => ({ scoringSystem: system, discardsRule: rule, raceSpecs: [{ raceType: "scratch", count: 1, weight: 1, config: {} }] });
const entries = ["A", "B", "C"].map((m, i) => ({ boatId: "B" + (i + 1), sailNo: String(5 + i), member: m, className: "Soling" }));
const round = (eventID, roundNo, date, order) => ({ eventID, roundNo, regattaDate: date, season: "2026-27", seriesId: "SER1", competitorCount: 3, entries,
  races: order.map(positions => ({ positions })) });

test("engine: low-point scoring, ranking, DNS penalty and RO average", () => {
  const series = { name: "S", resolvedFormat: fmt() };
  const parsed = { entries, competitorCount: 3, races: [
    { positions: ["B1", "B2"], dns: ["B3"] }, { positions: ["B2", "B3"], dnf: ["B1"] }, { positions: ["B1", "B2"], raceRO: ["B3"] }] };
  const r = E.scoreRound(parsed, [], series);
  const by = Object.fromEntries(r.ranked.map(x => [x.boatId, x]));
  assert.deepEqual(by.B1.racescore, [1, 4, 1]);            // DNF = competitors + 1
  assert.deepEqual(by.B3.racescore, [4, 2, 3]);            // RO = average of the other scores (rounded)
  assert.equal(by.B2.net, 5);
  assert.deepEqual(r.ranked.map(x => x.boatId), ["B2", "B1", "B3"]);
});

test("engine: discards, high-point and participation weighting", () => {
  const races = [0, 1, 2, 3].map(() => ({ positions: ["B1", "B2", "B3"] }));
  races[3] = { positions: ["B3", "B2", "B1"] };
  const low = E.scoreRound({ entries, competitorCount: 3, races }, [], { name: "S", resolvedFormat: fmt('{"thresholds":[4]}') });
  assert.equal(low.ranked.find(x => x.boatId === "B1").net, 3);   // 1+1+1+3, worst (3) dropped
  const high = E.scoreRound({ entries, competitorCount: 3, races: races.slice(0, 2) }, [], { name: "S", resolvedFormat: fmt("", "highpoint") });
  assert.equal(high.ranked[0].boatId, "B1"); assert.equal(high.ranked[0].net, 6);
  const part = E.scoreRound({ entries, competitorCount: 3, races: races.slice(0, 1) }, [], { name: "S", participation: { eligible: 10 }, resolvedFormat: fmt("", "highpoint") });
  assert.equal(part.ranked[0].net, 3);                              // (3 / 10) x (10 - 1 + 1) x 1
  assert.equal(E.points({ position: 1, competitors: 3, eligible: 10 }), 3);
});

test("engine: ties break on most 1sts (RRS A8.1)", () => {
  const ranked = E.rankScores([
    { boatId: "x", net: 6, placements: [2, 2, 2] }, { boatId: "y", net: 6, placements: [1, 1, 4] }], "lowpoint");
  assert.equal(ranked[0].boatId, "y");
});

function seed(path = ":memory:") {
  const db = openDb(path);
  db.prepare("INSERT INTO settings (key, value) VALUES ('season', '2026-27')").run();
  db.prepare("INSERT INTO racing_formats (format_id, name, scoring_system, discards_rule, active) VALUES ('F1','Std','lowpoint','','TRUE')").run();
  db.prepare("INSERT INTO race_specs (spec_id, format_id, sequence, race_type, count, weight, active) VALUES ('S1','F1',1,'scratch',1,1,'TRUE')").run();
  db.prepare("INSERT INTO series (id, series_name, allowed_classes, format_id, entry_required, entry_type, roster_mode) VALUES ('SER1','Test Series','Soling','F1','FALSE','boat','Class')").run();
  entries.forEach(e => db.prepare("INSERT INTO class_members (boat_id, active, member, class, sail_no) VALUES (?, 'TRUE', ?, 'Soling', ?)").run(e.boatId, e.member, e.sailNo));
  db.prepare("INSERT INTO roles (role, label, rank, active) VALUES ('editor','Editor',2,1),('admin','Admin',3,1)").run();
  db.prepare("INSERT INTO role_perms (role, domain, codes) VALUES ('editor','results','rw')").run();
  return db;
}
const editor = { email: "e@x.y", role: "editor", name: "Ed" };

test("validate, save two rounds, and the series overall (DNC, tie-break, correction)", () => {
  const db = seed(), ctx = { db, user: editor };
  const bad = R.validateResults({ rawData: { ...round("E1", 1, "03/10/2026", [["B1", "B2", "B3"]]), entries: [{ ...entries[0], sailNo: "99" }, entries[1], entries[2]] } }, ctx);
  assert.equal(bad.ok, false); assert.match(bad.errors.join(";"), /sail 99 differs/);
  const r1 = R.saveResultsFile({ rawData: round("E1", 1, "03/10/2026", [["B1", "B2", "B3"], ["B2", "B1", "B3"], ["B1", "B3", "B2"]]) }, ctx);
  assert.equal(r1.ok, true); assert.equal(r1.status, "new");
  assert.match(R.validateResults({ rawData: round("E9", 1, "10/10/2026", [["B1", "B2", "B3"]]) }, ctx).errors[0], /already held by event E1/);
  assert.equal(R.saveResultsFile({ rawData: round("E2", 2, "10/10/2026", [["B2", "B1", "B3"], ["B2", "B1", "B3"]]) }, ctx).ok, true);
  const d = R.seriesStandings({ seriesId: "SER1" }, ctx);
  assert.deepEqual(d.rows.map(r => [r.rank, r.member, r.net]), [[1, "B", 8], [2, "A", 8], [3, "C", 14]]);   // tie on 8: B has more 1sts
  assert.deepEqual(d.rows[0].scores, [6, 2]); assert.equal(d.rounds[0].dnc, 12);
  // a correction replaces the round; nothing is double counted
  assert.equal(R.saveResultsFile({ rawData: round("E2", 2, "10/10/2026", [["B3", "B2", "B1"], ["B3", "B2", "B1"]]) }, ctx).status, "correction");
  assert.equal(db.prepare("SELECT count(*) n FROM rounds").get().n, 2);
  assert.equal(R.seriesStandings({ seriesId: "SER1" }, ctx).rows.find(r => r.member === "C").net, 8 + 2);
  assert.equal(R.saveResultsFile({ rawData: round("E3", 3, "17/10/2026", [["B1", "B2", "B3"]]) }, { db, user: { ...editor, role: "viewer" } }).success, false);
  assert.equal(db.prepare("SELECT count(*) n FROM results_submissions WHERE status=?").get("processed").n, 3);
  assert.equal(R.listSubmissions({ status: "error" }, ctx).rows.length, 0);
  assert.equal(R.reprocessSubmission({ id: 1 }, ctx).ok, true);
});

test("A9 average, preview, eligible boats and the forward target", () => {
  const db = seed(), ctx = { db, user: editor };
  R.saveResultsFile({ rawData: round("E1", 1, "03/10/2026", [["B1", "B2", "B3"], ["B1", "B2", "B3"]]) }, ctx);
  R.saveResultsFile({ rawData: round("E2", 2, "10/10/2026", [["B2", "B1", "B3"]]) }, ctx);
  db.prepare("INSERT INTO avg_score_requests (request_id, member_name, boat_id, event_id, status) VALUES ('q1','C','B3','E2','APPROVED')").run();
  const row = R.seriesStandings({ seriesId: "SER1" }, ctx).rows.find(r => r.member === "C");
  assert.equal(row.avg[1], true);                  // C's round 2 replaced by the average of the other rounds
  assert.equal(row.scores[1], row.scores[0]);
  const p = R.scorePreview({ rawData: round("E5", 5, "24/10/2026", [["B3", "B1", "B2"]]) }, ctx);
  assert.equal(p.standings[0].member, "C");
  assert.equal(R.getEligibleBoats({ seriesId: "SER1" }, ctx).boats.length, 3);
  assert.equal(R.getEligibleBoats({ seriesId: "SER1", eventID: "G" }, ctx).boats.length, 3);
  return forward({ target: "fileGateway", body: { action: "validateResults", rawData: round("E7", 7, "31/10/2026", [["B1", "B2", "B3"]]) } }, ctx)
    .then(r => { assert.equal(r.ok, true); return forward({ target: "fileGateway", body: { action: "nope" } }, ctx); })
    .then(r => assert.match(r.error, /Not built yet/));
});

test("public series page is embeddable and escapes text", async () => {
  const db = seed();
  db.prepare("UPDATE class_members SET member = '<b>A</b>' WHERE boat_id = 'B1'").run();
  const e2 = entries.map(e => e.boatId === "B1" ? { ...e, member: "<b>A</b>" } : e);
  R.saveResultsFile({ rawData: { ...round("E1", 1, "03/10/2026", [["B1", "B2", "B3"]]), entries: e2 } }, { db, user: editor });
  const config = { allowedOrigins: ["https://club.example"], embedOrigins: [], tokenSecret: "s" };
  const server = createApp({ db, config }).listen(0);
  await new Promise(r => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const res = await fetch(base + "/results/series/SER1?embed=1");
    const html = await res.text();
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-security-policy"), /frame-ancestors 'self' https:\/\/club\.example/);
    assert.equal(res.headers.get("x-frame-options"), null);
    assert.match(html, /&lt;b&gt;A&lt;\/b&gt;/); assert.doesNotMatch(html, /<b>A<\/b>/);
    assert.equal((await (await fetch(base + "/results/series/SER1.json")).json()).rows.length, 3);
    assert.equal((await fetch(base + "/results/series/NOPE")).status, 404);
    assert.match(await (await fetch(base + "/engine/engine.js")).text(), /ENGINE_VERSION/);
  } finally { server.close(); }
});

test("rescore: fixes stored DNS/DNF points from the engine, with backup and audit row", () => {
  const fs = require("fs"), os = require("os"), path = require("path"), cp = require("child_process");
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "rs-")), "t.db"), db = seed(f);
  const ctx = { db, user: editor };
  const raw = round("E1", 1, "03/10/2026", [["B1", "B2"]]); raw.races[0].dns = ["B3"];
  assert.equal(R.saveResultsFile({ rawData: raw }, ctx).ok, true);
  db.prepare("UPDATE results SET points = 1 WHERE status = 'DNS'").run();          // what the old Sheets stored
  db.pragma("wal_checkpoint(TRUNCATE)"); db.close();
  const run = a => cp.execFileSync(process.execPath, ["src/rescore.js", ...a], { env: { ...process.env, DB_PATH: f }, encoding: "utf8" });
  assert.match(run([]), /1 need updating/);
  assert.match(run(["--apply"]), /1 updated/);
  const d2 = openDb(f);
  assert.equal(d2.prepare("SELECT points FROM results WHERE status = 'DNS'").get().points, 4);
  assert.equal(d2.prepare("SELECT count(*) n FROM audit_log WHERE detail LIKE 'rescore%'").get().n, 1);
  assert.ok(fs.readdirSync(path.dirname(f)).some(n => n.includes("before-rescore")));
  assert.match(run([]), /0 need updating/);
});

test("genReport: calls Gemini with standings and race-window weather", async () => {
  const { genReport, weatherFor } = require("../src/handlers/report");
  const db = seed(); process.env.GEMINI_API_KEY = "k";
  db.prepare("INSERT INTO weather_hourly_actual (\"at\", wind_direction, wind_kmh, temp_c) VALUES ('2026-10-03 13:00', 90, 12, 20), ('2026-10-03 16:00', 0, 5, 18)").run();
  assert.equal(weatherFor(db, "03/10/2026", "12:30", "14:00").length, 1);
  let sent; const fake = async (url, o) => { sent = JSON.parse(o.body); return { json: async () => ({ candidates: [{ content: { parts: [{ text: "Report body" }] } }] }) }; };
  const r = await genReport({ data: { ...round("E1", 1, "03/10/2026", [["B1", "B2", "B3"]]), regattaName: "Test Series", startTime: "12:30", endTime: "14:00", standings: [{ pos: 1 }] } }, { db, user: editor, fetch: fake });
  assert.match(r.report, /Report body/);
  assert.match(sent.contents[0].parts[0].text, /"windFrom":"E"/);
  assert.equal((await genReport({ data: {} }, { db, user: { ...editor, role: "viewer" }, fetch: fake })).success, false);
  delete process.env.GEMINI_API_KEY;
});

test("capture page: calendar feed, event status, drafts with locking, and upload", () => {
  const C = require("../src/handlers/calendar"), db = seed(), ctx = { db, user: { ...editor, role: "editor" } };
  const ev = (k, d, extra = {}) => db.prepare("INSERT INTO events (hex_key, date, start, finish, class, regatta_type, event_type, season, series_id, results) VALUES (?,?,?,?,?,?,?,?,?,?)")
    .run(k, d, "10:00", "12:00", extra.cls || "Soling", "Scratch", "Race", "2026-27", "SER1", "");
  ev("E1", "2026-10-03"); ev("E2", "2026-10-10"); ev("E3", "2026-11-14");
  const feed = C.calendarFeed(db, new Date(2026, 9, 1));
  const all = feed.months.flatMap(m => m.events);
  assert.deepEqual(all.map(e => e.hexKey), ["E1", "E2", "E3"]);
  assert.equal(all[1].roundNum, 2); assert.equal(all[0].dateLabel, "SAT 03 OCT"); assert.equal(all[0].results, "Not Started");
  assert.equal(C.getEvent({ event: "E2" }, ctx).months[0].events[0].eventName, "Soling Scratch Rd 2");
  assert.equal(C.getEvent({ event: "nope" }, ctx).found, false);
  assert.equal(C.setResults({ hexKey: "E1", results: "Captured" }, ctx).success, true);
  assert.equal(C.setResults({ hexKey: "E1", results: "Bogus" }, ctx).error, "Invalid hexKey or results");
  assert.equal(C.setResults({ hexKey: "E1", results: "Captured" }, { db, user: { ...editor, role: "viewer" } }).code, "FORBIDDEN");
  // drafts: first save, conflict on stale rev, lock held by another user
  const s1 = C.saveCapture({ hexKey: "E1", baseRev: 0, state: "{}" }, ctx);
  assert.equal(s1.rev, 1);
  assert.equal(C.saveCapture({ hexKey: "E1", baseRev: 0, state: "{}" }, ctx).conflict, true);
  const other = { db, user: { ...editor, email: "o@x.y" } };
  assert.equal(C.saveCapture({ hexKey: "E1", baseRev: 1, state: "{}" }, other).locked, true);
  assert.equal(C.saveCapture({ hexKey: "E1", baseRev: 1, state: "{}", takeover: true }, other).rev, 2);
  assert.equal(C.loadCapture({ hexKey: "E1" }, ctx).lockedBy, "o@x.y");
  assert.equal(C.saveCapture({ hexKey: "E1", baseRev: 0 }, { db, user: { ...editor, role: "viewer" } }).code, "FORBIDDEN");
  // upload: the page's base64 JSON becomes a scored round, event goes Processed, report kept in rounds.notes
  const raw = { ...round("E1", 1, "03/10/2026", [["B1", "B2", "B3"]]), raceReport: "Good day" };
  const up = R.uploadNew({ folder: "upload", data: Buffer.from(JSON.stringify(raw)).toString("base64") }, ctx);
  assert.equal(up.ok, true);
  assert.equal(db.prepare("SELECT results FROM events WHERE hex_key='E1'").get().results, "Processed");
  assert.equal(db.prepare("SELECT notes FROM rounds WHERE event_id='E1'").get().notes, "Good day");
  assert.equal(C.setResults({ hexKey: "E1", results: "Captured" }, ctx).skipped, true);
  // social: scored as scratch under the SOCIAL series, with no series or format set up
  const soc = { eventID: "S1", roundNo: "", regattaDate: "05/12/2026", season: "Practice", eventType: "Social", className: "Social", competitorCount: 3, entries,
    races: [{ positions: ["B2", "B1"], dns: ["B3"] }, { positions: ["B2", "B3", "B1"] }] };
  assert.equal(R.validateResults({ rawData: soc }, ctx).ok, true);
  assert.equal(R.scorePreview({ rawData: soc }, ctx).standings[0].boatId, "B2");
  assert.equal(R.uploadNew({ folder: "processed", data: Buffer.from(JSON.stringify(soc)).toString("base64") }, ctx).ok, true);
  assert.equal(db.prepare("SELECT series_id, round_no FROM rounds WHERE event_id='S1'").get().series_id, "SOCIAL");
  assert.equal(R.uploadNew({ folder: "processed", data: Buffer.from(JSON.stringify({ eventID: "E2", status: "Abandoned" })).toString("base64") }, ctx).recorded, true);
  assert.equal(forward && true, true);
});
