const test = require("node:test");
const assert = require("node:assert");
const { openDb } = require("../src/db");
const L = require("../src/late-results");
const W = require("../src/webquery");
const D = require("../src/daily");
const H = require("../src/handlers/dailyEmail");

const config = { publicUrl: "https://smmc.test", mailDomain: "smmc.test", lateAfterDays: 2, lateEveryDays: 2, lateFromDate: "2026-10-01" };
const NOW = new Date("2026-12-16T00:00:00Z");   // 11:00 on 16 Dec in Sydney
function seed() {
  const db = openDb(":memory:");
  db.prepare("INSERT INTO roles (role, label, rank, active) VALUES ('committee','Committee',2,1)").run();
  db.prepare("INSERT INTO role_perms (role, domain, codes) VALUES ('committee','tracking','rw')").run();
  db.prepare("INSERT INTO classes (class_id, class_name, coordinator) VALUES ('c1','Soling','Ann Coord'), ('c2','IOM','No Email'), ('c3','DF65','')").run();
  db.prepare("INSERT INTO members (id, member_name, email) VALUES ('m1','Ann Coord','ann@x.y'), ('m2','No Email','')").run();
  db.prepare("INSERT INTO committee (role, member, email) VALUES ('President','Pat','pat@x.y'), ('Race Coordinator','Rae','rae@x.y'), ('Secretary','Sam','sam@x.y'), ('Treasurer','Tim','')").run();
  const ev = db.prepare("INSERT INTO events (hex_key, date, class, regatta_type, round_no, results, rescheduled_date) VALUES (?,?,?,?,?,?,?)");
  ev.run("h1", "2026-12-12", "Soling", "Club", "3", "Not Started", "");          // 4 days late: due
  ev.run("h2", "2026-12-15", "Soling", "Club", "4", "Not Started", "");          // 1 day late: not yet
  ev.run("h3", "2026-12-01", "Soling", "Club", "1", "Processed", "");            // done
  ev.run("h4", "2026-12-01", "Soling", "Club", "2", "Not Started", "2026-12-15"); // rescheduled to yesterday: not yet
  ev.run("h5", "2026-09-01", "Soling", "Club", "0", "Not Started", "");          // before the from date
  ev.run("h6", "2026-12-10", "IOM", "Club", "1", "Not Started", "");             // coordinator has no email
  ev.run("h7", "2026-12-10", "DF65", "Club", "1", "Not Started", "");            // class has no coordinator
  return db;
}
const mailer = sent => ({ send: async m => { sent.push(m); } });

test("late results: a due event emails its coordinator, copies the roles, and is not repeated until the interval passes", async () => {
  const db = seed(), sent = [], ctx = { db, config, mail: mailer(sent) };
  const dry = await L.checkLateResults(ctx, { dryRun: true, now: NOW });
  assert.equal(dry.due.length, 1); assert.equal(sent.length, 0);
  const r = await L.checkLateResults(ctx, { now: NOW });
  assert.deepEqual([r.sent, r.skipped], [1, 2]);
  assert.equal(sent[0].to, "ann@x.y");
  assert.deepEqual(sent[0].cc.split(",").sort(), ["pat@x.y", "rae@x.y"]);
  assert.match(sent[0].html, /Soling Club Rd 3/); assert.match(sent[0].html, /outstanding=h1/);
  const row = db.prepare("SELECT * FROM email_tracking WHERE batch_key = 'LATE-h1'").get();
  assert.deepEqual([row.contact_name, row.email_status, row.recipient_email], ["Ann Coord", "Sent", "ann@x.y"]);
  const count = () => db.prepare("SELECT count(*) n FROM email_tracking WHERE batch_key = 'LATE-h1'").get().n;
  await L.checkLateResults(ctx, { now: new Date(NOW.getTime() + 864e5) });                      // next day: h1 is under 2 days since its reminder
  assert.equal(count(), 1);
  await L.checkLateResults(ctx, { now: new Date(NOW.getTime() + 2 * 864e5) });                  // two days on: reminder 2
  assert.equal(count(), 2);
  assert.equal(db.prepare(`SELECT reminder_sent r FROM email_tracking WHERE batch_key = 'LATE-h1' ORDER BY _id LIMIT 1`).get().r, "Yes");
});

test("late results: the Late Submission template is used when it exists", async () => {
  const db = seed(), sent = [];
  db.prepare("INSERT INTO email_templates (template_id, name, subject_prefix, default_subject, default_cc, body) VALUES ('t1','Late Submission','[SMMC]','Results due: ${event}','extra@x.y','<p>Hello #{coordinator}, reminder ${reminderNo}, ${daysOverdue} days</p>')").run();
  await L.checkLateResults({ db, config, mail: mailer(sent) }, { now: NOW });
  assert.equal(sent[0].subject, "[SMMC] Results due: Soling Club Rd 3");
  assert.match(sent[0].html, /Hello Ann Coord, reminder 1, 4 days/); assert.ok(sent[0].cc.includes("extra@x.y"));
});

test("late results: the gateway action needs write access and dry run needs no mail setup", async () => {
  const db = seed(), user = { email: "c@x.y", role: "committee" };
  const dry = await H.runLateResults({ dryRun: true }, { db, config, user, mail: null }); assert.equal(dry.success, true); assert.equal(dry.due.length, 1);
  assert.match((await H.runLateResults({}, { db, config, user, mail: null })).error, /SMTP_HOST/);
  assert.match((await H.runLateResults({ dryRun: true }, { db, config, user: { email: "v@x.y", role: "nobody" } })).error, /./);
});

test("daily: runs once a day, from its hour, and survives a restart", async () => {
  const db = seed(); let n = 0;
  const at = iso => D.runDaily({ db }, "x", 8, async () => { n++; }, new Date(iso));
  assert.equal(await at("2026-12-15T19:00:00Z"), false);   // 06:00 Sydney: too early
  assert.equal(await at("2026-12-15T22:00:00Z"), true);    // 09:00 Sydney
  assert.equal(await at("2026-12-16T01:00:00Z"), false);   // same day
  assert.equal(await at("2026-12-16T22:00:00Z"), true);    // next day
  assert.equal(n, 2);
});

const form = (id, text, extra = {}) => ({ messageId: id, date: new Date("2026-12-15T05:00:00Z"), from: "no-reply@weebly.com", replyTo: "visitor@x.y", subject: "New Form Entry: Contact Form", text, ...extra });

test("web queries: each new form email is forwarded to every committee address once", async () => {
  const db = seed(), sent = [], ctx = { db, config, mail: mailer(sent) };
  const read = async () => [form("<a@w>", "Name: Jo Visitor\nMessage: <b>Hi</b> there")];
  const r = await W.runWebQueries(ctx, read, { now: NOW });
  assert.deepEqual(r, { found: 1, forwarded: 1 });
  assert.deepEqual(sent.map(m => m.to).sort(), ["pat@x.y", "rae@x.y", "sam@x.y"]);
  assert.equal(sent[0].subject, "Attention: Web Query - Jo Visitor / New Form Entry: Contact Form"); assert.equal(sent[0].replyTo, "visitor@x.y");
  assert.match(sent[0].html, /&lt;b&gt;Hi&lt;\/b&gt; there/);                       // the visitor's text is escaped
  assert.equal(db.prepare("SELECT count(*) n FROM email_tracking WHERE contact_role = 'Committee Member'").get().n, 3);
  assert.deepEqual(await W.runWebQueries(ctx, read, { now: NOW }), { found: 0, forwarded: 0 });   // not forwarded twice
  assert.equal(sent.length, 3);
});

test("web queries: a failed send is tried again on the next run", async () => {
  const db = seed(); let fail = true, sent = [];
  const ctx = { db, config, mail: { send: async m => { if (fail) throw new Error("smtp down"); sent.push(m); } } };
  const read = async () => [form("<b@w>", "Name: Al")];
  assert.equal((await W.runWebQueries(ctx, read, { now: NOW })).forwarded, 0);
  assert.equal(db.prepare("SELECT count(*) n FROM web_queries").get().n, 0);
  fail = false;
  assert.equal((await W.runWebQueries(ctx, read, { now: NOW })).forwarded, 1); assert.equal(sent.length, 3);
});

test("web queries: the gateway action forwards through the supplied reader and needs mail set up", async () => {
  const db = seed(), user = { email: "c@x.y", role: "committee" }, sent = [];
  const ok = await H.runWebQueries({}, { db, config, user, mail: mailer(sent), readForms: async () => [form("<c@w>", "Name: Bo")] });
  assert.equal(ok.success, true); assert.equal(ok.forwarded, 1);
  assert.match((await H.runWebQueries({}, { db, config, user, mail: null })).error, /SMTP_HOST/);
});
