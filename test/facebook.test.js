const test = require("node:test");
const assert = require("node:assert");
const { openDb } = require("../src/db");
const R = require("../src/handlers/results");
const FBH = require("../src/handlers/facebook");
const F = require("../src/facebook");
const { createDrive } = require("../src/drive");

const entries = ["Alex", "Sam", "Lee"].map((m, i) => ({ boatId: "B" + (i + 1), sailNo: String(5 + i), member: m, className: "Soling" }));
const round = (eventID, roundNo, date, order) => ({ eventID, roundNo, regattaDate: date, season: "2026-27", seriesId: "SER1", competitorCount: 3, entries, regattaName: "Spring Cup", raceReport: "Good breeze today.",
  races: order.map(positions => ({ positions })) });
function seed() {
  const db = openDb(":memory:");
  db.prepare("INSERT INTO settings (key, value) VALUES ('season', '2026-27')").run();
  db.prepare("INSERT INTO racing_formats (format_id, name, scoring_system, discards_rule, active) VALUES ('F1','Std','lowpoint','','TRUE')").run();
  db.prepare("INSERT INTO race_specs (spec_id, format_id, sequence, race_type, count, weight, active) VALUES ('S1','F1',1,'scratch',1,1,'TRUE')").run();
  db.prepare("INSERT INTO series (id, series_name, allowed_classes, format_id, entry_required, entry_type, roster_mode) VALUES ('SER1','Test Series','Soling','F1','FALSE','boat','Class')").run();
  entries.forEach(e => db.prepare("INSERT INTO class_members (boat_id, active, member, class, sail_no) VALUES (?, 'TRUE', ?, 'Soling', ?)").run(e.boatId, e.member, e.sailNo));
  db.prepare("INSERT INTO roles (role, label, rank, active) VALUES ('editor','Editor',2,1),('admin','Admin',3,1)").run();
  db.prepare("INSERT INTO role_perms (role, domain, codes) VALUES ('editor','results','rw'),('editor','media','rw')").run();
  return db;
}
const editor = { email: "e@x.y", role: "editor", name: "Ed" };
const config = { fbPageId: "123", fbPageToken: "tok", club: {}, secretaryEmail: "sec@x.y", weatherTz: "Australia/Sydney" };
const okFetch = (calls = []) => async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200, text: async () => JSON.stringify({ id: "1", post_id: "123_99" }) }; };

test("facebook: a stored round queues one RESULTS post and draws a PNG results card", async () => {
  const db = seed(), ctx = { db, user: editor, config };
  const r = R.saveResultsFile({ rawData: round("EV000001", 1, "03/10/2026", [["B1", "B2", "B3"], ["B2", "B1", "B3"]]) }, ctx);
  assert.equal(r.ok, true, JSON.stringify(r));
  const q = db.prepare("SELECT * FROM post_queue").all();
  assert.equal(q.length, 1); assert.equal(q[0].status, "PENDING"); assert.equal(q[0].post_type, "RESULTS"); assert.equal(q[0].hex_key, "EV000001"); assert.equal(q[0].race_report, "Good breeze today.");
  R.saveResultsFile({ rawData: round("EV000001", 1, "03/10/2026", [["B2", "B1", "B3"]]) }, ctx);   // a correction does not post again
  assert.equal(db.prepare("SELECT count(*) n FROM post_queue").get().n, 1);
  const png = await F.renderForRow({ db, config }, q[0]);
  assert.equal(png.subarray(1, 4).toString(), "PNG"); assert.ok(png.length > 3000);
  const svg = F.resultsSvg(F.cardData(db, "EV000001"), F.clubInfo(config));
  assert.match(svg, /Spring Cup|Test Series/); assert.match(svg, />Alex</);
});

test("facebook: nothing is queued when Facebook is not set up, or a social event did not opt in", () => {
  const db = seed(), none = { club: {} };
  assert.equal(F.enqueueResults(db, none, { eventId: "E1", regattaName: "X", date: "2026-10-03" }), null);
  assert.equal(F.enqueueResults(db, config, { eventId: "E1", regattaName: "X", date: "2026-10-03", social: true, postFacebook: false }), null);
  assert.ok(F.enqueueResults(db, config, { eventId: "E1", regattaName: "X", date: "2026-10-03", social: true, postFacebook: true }));
});

test("facebook: processing posts to the Graph API; a failure is kept with its reason and can be re-queued", async () => {
  const db = seed(), calls = [], ctx = { db, user: editor, config, fetch: okFetch(calls) };
  R.saveResultsFile({ rawData: round("EV000002", 1, "03/10/2026", [["B1", "B2", "B3"]]) }, ctx);
  const out = await F.processNext(ctx);
  assert.equal(out.status, "POSTED"); assert.equal(out.postId, "123_99");
  assert.match(calls[0].url, /\/123\/photos$/); assert.ok(calls[0].init.body instanceof FormData);
  const row = db.prepare("SELECT * FROM post_queue").get();
  assert.equal(row.status, "POSTED"); assert.equal(row.post_id, "123_99"); assert.ok(row.completed);
  assert.equal((await F.processNext(ctx)).done, false);
  db.prepare("UPDATE post_queue SET status = 'PENDING'").run();
  const bad = await F.processNext({ ...ctx, fetch: async () => ({ ok: false, status: 400, text: async () => JSON.stringify({ error: { message: "Invalid OAuth access token" } }) }) });
  assert.equal(bad.status, "FAILED"); assert.match(db.prepare("SELECT error FROM post_queue").get().error, /Invalid OAuth/);
});

test("facebook: event notices are drafted for the weekend, approved on Thursday, and posted with a drawn graphic", async () => {
  const db = seed(), ctx = { db, user: editor, config, fetch: okFetch(), mail: async () => {} };
  const ev = (key, date, type = "Competition", results = "") => db.prepare("INSERT INTO events (hex_key, date, start, finish, class, regatta_type, event_type, results, event_name, series_id) VALUES (?,?,?,?,?,?,?,?,?,?)")
    .run(key, date, "11:00 AM", "3:00 PM", "Soling", "Club Race", type, results, "Soling Club Race", "SER1");
  ev("K1", "2026-12-19"); ev("K2", "2026-12-19", "Social"); ev("K3", "2026-12-20", "Competition", "Cancelled"); ev("K4", "2026-12-26");
  db.prepare("INSERT INTO weather_daily_forecast (date, weather_code, wind_speed_10m_mean, winddirection_10m_dominant, temperature_2m_min, temperature_2m_max, precipitation_sum) VALUES ('2026-12-19', 2, 12.4, 45, 14, 24, 0)").run();
  assert.deepEqual(F.upcomingWeekend("2026-12-16"), ["2026-12-19", "2026-12-20"]);
  assert.equal(await F.createWeekendNotices(ctx, "2026-12-16"), 1);
  assert.equal(await F.createWeekendNotices(ctx, "2026-12-16"), 0);   // once only
  const n = db.prepare("SELECT * FROM post_queue").get();
  assert.equal(n.status, "DRAFT"); assert.equal(n.post_type, "EVENT_NOTICE"); assert.match(n.weather_snippet, /Partly cloudy.*14°C – 24°C.*12 kn NE/); assert.match(n.race_report, /UPCOMING EVENT NOTICE/);
  assert.equal(F.approveNotices(db), 1);
  const out = await F.processNext(ctx);
  assert.equal(out.status, "POSTED");
});

test("facebook: scheduler runs each daily step once, archives old posts, checks the token", async () => {
  const db = seed(), sent = [], ctx = { db, user: editor, config, fetch: async url => ({ ok: true, status: 200, text: async () => JSON.stringify(/\/me\?/.test(url) ? { error: { message: "token expired" } } : { id: "1", post_id: "1_2" }) }), mail: async (...a) => sent.push(a) };
  db.prepare("INSERT INTO events (hex_key, date, start, class, event_type, event_name) VALUES ('K1','2026-12-19','11:00 AM','Soling','Competition','Race')").run();
  const wed = new Date("2026-12-16T00:30:00Z");   // Wed 11:30 Sydney
  const a = await F.tick(ctx, wed), b = await F.tick(ctx, wed);
  assert.equal(a.drafted, 1); assert.equal(a.token.ok, false); assert.equal(sent.length, 2);   // draft summary + expired-token alert
  assert.equal(b.drafted, undefined); assert.equal(b.token, undefined);
  const thu = await F.tick(ctx, new Date("2026-12-16T22:30:00Z"));   // Thu 09:30 Sydney
  assert.equal(thu.approved, 1); assert.equal(thu.posted, 0);
  db.prepare("INSERT INTO post_queue (status, post_type, completed, regatta_name) VALUES ('POSTED','RESULTS','2026-10-01T00:00:00Z','old'), ('POSTED','RESULTS',?, 'new')").run(new Date().toISOString());
  assert.equal(F.archiveOld(db), 1);
  assert.equal(db.prepare("SELECT count(*) n FROM post_queue_archive").get().n, 1);
});

test("facebook: gateway actions preview, process, list and upload backgrounds", async () => {
  const db = seed(), files = [], drive = createDrive(async o => {
    if (o.method === "GET" && /\/files$/.test(o.url)) return { files: [{ id: "f1", name: "Soling.jpg", mimeType: "image/jpeg" }] };
    if (o.method === "POST") { files.push(o); return { id: "new1", name: "bg.png" }; }
    throw new Error("unexpected " + o.method + " " + o.url);
  });
  const ctx = { db, user: editor, config: { ...config, eventBgFolderId: "FOLDER" }, fetch: okFetch(), drive };
  R.saveResultsFile({ rawData: round("EV000003", 1, "03/10/2026", [["B1", "B2", "B3"]]) }, ctx);
  const pv = await FBH.previewFacebookImage({ spreadsheetId: "EV000003", sheetId: "x" }, ctx);
  assert.match(pv.imageBase64, /^data:image\/png;base64,/);
  assert.equal((await FBH.previewFacebookImage({ spreadsheetId: "NOPE" }, ctx)).success, false);
  assert.deepEqual((await FBH.listBackgroundImages({}, ctx)).files, [{ id: "f1", name: "Soling.jpg" }]);
  const up = await FBH.uploadNoticeBackground({ name: "bg.png", mimeType: "image/png", data: Buffer.from("x").toString("base64") }, ctx);
  assert.equal(up.fileId, "new1"); assert.match(files[0].headers["Content-Type"], /multipart\/related/);
  assert.equal((await FBH.uploadNoticeBackground({ name: "a.pdf", mimeType: "application/pdf", data: "eA==" }, ctx)).success, false);
  const run = await FBH.processFacebookQueue({}, ctx);
  assert.equal(run.success, true); assert.equal(db.prepare("SELECT status FROM post_queue").get().status, "POSTED");
  assert.equal((await FBH.processFacebookQueue({}, { ...ctx, config: { club: {} } })).success, false);
  assert.equal((await FBH.processFacebookQueue({}, { ...ctx, user: { email: "v@x.y", role: "viewer" } })).success, false);
});
