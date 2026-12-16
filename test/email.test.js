const test = require("node:test");
const assert = require("node:assert");
const { openDb } = require("../src/db");
const H = require("../src/handlers/email");
const E = require("../src/email");
const forward = require("../src/handlers/forward");
const { createDrive } = require("../src/drive");

function seed() {
  const db = openDb(":memory:");
  db.prepare("INSERT INTO roles (role, label, rank, active) VALUES ('editor','Editor',2,1),('viewer','Viewer',1,1)").run();
  db.prepare("INSERT INTO role_perms (role, domain, codes) VALUES ('editor','tracking','rwd'),('editor','email','rwd'),('viewer','tracking','r')").run();
  return db;
}
const editor = { email: "e@x.y", role: "editor", name: "Ed" };
function ctxFor(db, extra = {}) {
  const sent = [];
  const mail = { send: async m => { if (/fail/.test(m.to)) throw new Error("550 mailbox unavailable"); sent.push(m); } };
  return { db, user: editor, config: { publicUrl: "https://smmc.test", emailJobs: true }, mail, drive: createDrive(async () => ({})), sent, ...extra };
}
const track = (db, batch, key, email, status = "Scheduled") => db.prepare(`INSERT INTO email_tracking (batch_key, contact_name, email_status, "key", recipient_email, open_count) VALUES (?,?,?,?,?,0)`).run(batch, "N", status, key, email);

test("email: sendNow sends one tracked email per recipient, CC/BCC once, pixel added, failures reported", async () => {
  const db = seed(), c = ctxFor(db);
  const r = await H.sendNow({ batchKey: "B1", subject: "AGM", cc: "cc@x.y", bcc: "bcc@x.y",
    recipients: [{ email: "a@x.y", name: "A", key: "K1", resolvedBody: "<p>Hi A</p>" }, { email: "b@x.y", name: "B", key: "K2", resolvedBody: "<p>Hi B</p>" }, { email: "fail@x.y", name: "F", key: "K3", resolvedBody: "x" }],
    attachments: { files: [{ name: "a.txt", mimeType: "text/plain", data: Buffer.from("hello").toString("base64") }], notes: [{ name: "Note: 1", html: "<p>n</p>" }] } }, c);
  assert.equal(r.success, true);
  assert.deepEqual(r.results.map(x => x.ok), [true, true, false]); assert.match(r.results[2].error, /550/);
  assert.equal(c.sent.length, 2); assert.equal(c.sent[0].cc, "cc@x.y"); assert.equal(c.sent[1].cc, undefined);
  assert.match(c.sent[0].html, /smmc\.test\/e\/open\?key=K1/); assert.equal(c.sent[0].attachments.length, 2); assert.equal(c.sent[0].attachments[1].filename, "Note 1.html");
});

test("email: test sends are marked, carry no pixel, and a viewer cannot send", async () => {
  const db = seed(), c = ctxFor(db);
  await H.sendNow({ test: true, subject: "Hello", recipients: [{ email: "a@x.y", key: "T", resolvedBody: "<p>x</p>" }] }, c);
  assert.equal(c.sent[0].subject, "[TEST] Hello"); assert.doesNotMatch(c.sent[0].html, /e\/open/);
  const v = await H.sendNow({ subject: "x", recipients: [] }, { ...c, user: { email: "v@x.y", role: "viewer" } });
  assert.equal(v.success, false);
  const none = await H.sendNow({ subject: "x", recipients: [] }, { ...c, mail: undefined });
  assert.match(none.error, /not set up/);
});

test("email: an attachment over 20 MB stops the send before anything goes out", async () => {
  const db = seed(), c = ctxFor(db);
  const big = Buffer.alloc(21 * 1048576).toString("base64");
  const r = await H.sendNow({ subject: "x", recipients: [{ email: "a@x.y", key: "K" }], attachments: { files: [{ name: "big.bin", data: big }] } }, c);
  assert.equal(r.success, false); assert.match(r.error, /20 MB/); assert.equal(c.sent.length, 0);
});

test("email: Drive attachments are fetched (Google files as PDF) and stashed uploads return their ids", async () => {
  const db = seed(), calls = [];
  const drive = createDrive(async o => {
    calls.push(o.method + " " + o.url);
    if (/files\/DOC1\/export/.test(o.url)) return Buffer.from("%PDF-export");
    if (/files\/PDF1/.test(o.url) && o.params && o.params.alt === "media") return Buffer.from("%PDF-raw");
    if (/files\/DOC1/.test(o.url)) return { id: "DOC1", name: "Agenda", mimeType: "application/vnd.google-apps.document" };
    if (/files\/PDF1/.test(o.url)) return { id: "PDF1", name: "Rules.pdf", mimeType: "application/pdf" };
    if (o.method === "POST" && /upload/.test(o.url)) return { id: "UP1", name: "a.txt" };
    if (o.method === "POST") return { id: "FOLD1" };
    return {};
  });
  const c = ctxFor(db, { drive });
  const att = await E.buildAttachments(c, { driveIds: ["DOC1", "PDF1"] });
  assert.deepEqual(att.map(a => a.filename), ["Agenda.pdf", "Rules.pdf"]);
  const s = await H.stashAttachments({ attachments: { files: [{ name: "a.txt", data: "aGk=" }] } }, c);
  assert.equal(s.success, true); assert.equal(s.files[0].id, "UP1");
  assert.ok(db.prepare("SELECT value FROM settings WHERE key = 'email.attachFolder'").get());
  const bad = await H.resolveDriveFile({ link: "not a link" }, c);
  assert.match(bad.error, /does not look like/);
});

test("email: a scheduled send waits until due, then sends once, updates Tracking, files Sent and the dashboard", async () => {
  const db = seed(), c = ctxFor(db);
  track(db, "S1", "R1", "a@x.y"); track(db, "S1", "R2", "fail@x.y");
  const soon = new Date(Date.now() + 3600e3).toISOString();
  assert.equal((await H.createScheduledTrigger({ draftId: "S1", scheduledAt: "2000-01-01T00:00", subject: "x" }, c)).success, false);
  const r = await H.createScheduledTrigger({ draftId: "S1", scheduledAt: soon, subject: "Reminder", to: "a@x.y, fail@x.y", key: "AGM", body: "<p>hi</p>",
    recipients: [{ email: "a@x.y", name: "A", key: "R1", resolvedBody: "<p>hi A</p>" }, { email: "fail@x.y", name: "F", key: "R2", resolvedBody: "<p>hi F</p>" }] }, c);
  assert.equal(r.success, true);
  assert.equal(await E.runDue(c), 0); assert.equal(c.sent.length, 0);
  assert.equal(await E.runDue(c, new Date(Date.now() + 7200e3)), 1);
  assert.equal(await E.runDue(c, new Date(Date.now() + 7200e3)), 0);   // not twice
  assert.equal(c.sent.length, 1);
  const t = db.prepare(`SELECT "key", email_status FROM email_tracking ORDER BY "key"`).all();
  assert.deepEqual(t.map(x => x.email_status), ["Sent", "Failed"]);
  assert.equal(db.prepare("SELECT count(*) n FROM email_drafts").get().n, 0);
  assert.equal(db.prepare("SELECT recipient_count n FROM sent_emails WHERE sent_id='S1'").get().n, 2);
  const d = db.prepare("SELECT * FROM email_dashboard WHERE key='S1'").get();
  assert.equal(d.communication_title, "Reminder"); assert.equal(d.requests_sent, "1");
});

test("email: a scheduled send that cannot send keeps its draft marked Failed; cancel clears Tracking and the draft", async () => {
  const db = seed(), c = ctxFor(db), soon = new Date(Date.now() + 3600e3).toISOString();
  track(db, "S2", "Q1", "fail@x.y");
  await H.createScheduledTrigger({ draftId: "S2", scheduledAt: soon, subject: "x", recipients: [{ email: "fail@x.y", key: "Q1", resolvedBody: "x" }] }, c);
  await E.runDue(c, new Date(Date.now() + 7200e3));
  assert.match(db.prepare("SELECT status FROM email_drafts WHERE draft_id='S2'").get().status, /^Failed: 550/);
  track(db, "S3", "P1", "a@x.y");
  await H.createScheduledTrigger({ draftId: "S3", scheduledAt: soon, subject: "x", recipients: [{ email: "a@x.y", key: "P1" }] }, c);
  assert.equal((await H.cancelScheduledTrigger({ draftId: "S3" }, c)).success, true);
  assert.equal(db.prepare(`SELECT email_status s FROM email_tracking WHERE "key"='P1'`).get().s, "Cancelled");
  assert.equal(db.prepare("SELECT count(*) n FROM email_drafts WHERE draft_id='S3'").get().n, 0);
});

test("email: opens are counted by key, first open date kept, dashboard shows % opened", () => {
  const db = seed();
  track(db, "O1", "X1", "a@x.y", "Sent"); track(db, "O1", "X2", "b@x.y", "Sent");
  assert.equal(E.recordOpen(db, "X1"), true); E.recordOpen(db, "X1"); assert.equal(E.recordOpen(db, "nope"), false);
  const r = db.prepare(`SELECT date_opened, open_count FROM email_tracking WHERE "key"='X1'`).get();
  assert.equal(r.open_count, 2); assert.ok(r.date_opened);
  E.refreshDashboard(db, "O1", "Test");
  const d = db.prepare("SELECT * FROM email_dashboard WHERE key='O1'").get();
  assert.equal(d.emails_opened, "1"); assert.equal(d.pct_opened, "50%");
  assert.equal(E.GIF.subarray(0, 3).toString(), "GIF");
});

test("email: Home's page actions work through forward: fetchEmail, templates and signatures, tracking writes", async () => {
  const db = seed(), c = ctxFor(db);
  const f = body => forward({ target: "emailGateway", body }, c), t = body => forward({ target: "emailTemplates", body }, c);
  track(db, "F1", "Z1", "a@x.y", "Sent");
  const got = await f({ action: "fetchEmail", sheet: "Tracking" });
  assert.equal(got.values.length, 1); assert.equal(got.values[0]["Recipient Email"], "a@x.y");
  assert.equal((await f({ action: "fetchEmail", sheet: "Users" })).success, false);
  const a = await t({ action: "append", sheet: "EmailTemplates", key: "TemplateID", data: { TemplateID: "T1", Name: "AGM", Body: "<p>x</p>" } });
  assert.equal(a.success, true, JSON.stringify(a));
  assert.equal((await t({ action: "update", sheet: "EmailTemplates", key: "TemplateID", data: { TemplateID: "T1", Name: "AGM 2" } })).success, true);
  assert.ok((await t({ action: "fetch", sheet: "EmailTemplates" })).values.some(v => v.Name === "AGM 2"));
  assert.equal((await t({ action: "append", sheet: "Signatures", key: "SignatureID", data: { SignatureID: "G1", Name: "Sec", Body: "<p>sig</p>" } })).success, true);
  assert.equal((await t({ action: "delete", sheet: "EmailTemplates", key: "TemplateID", id: "T1" })).success, true);
  // what the page writes after a send: Tracking row with the campaign fields, Sent row with Body, update by Key
  const data = require("../src/handlers/data");
  const w = data.append({ domain: "tracking", sheet: "Tracking", rowData: { "Batch Key": "F2", "Key": "Z2", "Email Status": "Sent", "Recipient Email": "b@x.y", "Reply Expected": "Yes", "Subject": "S", "Template": "AGM", "Sent By": "e@x.y", "Resend Of": "" } }, c);
  assert.equal(w.success, true); assert.equal(w.warnings, undefined);
  assert.equal(data.append({ domain: "tracking", sheet: "Sent", rowData: { "Sent ID": "F2", "Key": "k", "Subject": "S", "Body": "<p>b</p>", "BCC": "q@x.y", "Attachments": "[]" } }, c).warnings, undefined);
  assert.equal(data.update({ domain: "tracking", sheet: "Tracking", hexKey: "Z2", updates: { "Email Status": "Updated" } }, c).success, true);
  assert.equal(db.prepare("SELECT email_status s FROM email_tracking WHERE \"key\"='Z2'").get().s, "Updated");
});

test("email: svcSend needs the internal key, tracks each recipient and sends", async () => {
  const db = seed(), c = { ...ctxFor(db), user: null, config: { internalKey: "k1", tokenSecret: "s", publicUrl: "" } };
  assert.equal((await H.svcSend({ key: "wrong", recipients: [] }, c)).code, "AUTH");
  const r = await H.svcSend({ key: "k1", batchKey: "N1", subject: "Nominations", title: "Nominations", recipients: [{ email: "a@x.y", name: "A", resolvedBody: "<p>hi</p>" }] }, c);
  assert.equal(r.success, true); assert.equal(c.sent.length, 1);
  assert.equal(db.prepare("SELECT email_status s FROM email_tracking WHERE batch_key='N1'").get().s, "Sent");
});
