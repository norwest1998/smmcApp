const test = require("node:test");
const assert = require("node:assert");
const { openDb } = require("../src/db");
const N = require("../src/handlers/notes");
const forward = require("../src/handlers/forward");
const { createDrive } = require("../src/drive");

function seed() {
  const db = openDb(":memory:");
  db.prepare("INSERT INTO roles (role, label, rank, active) VALUES ('editor','Editor',2,1),('viewer','Viewer',1,1)").run();
  db.prepare("INSERT INTO role_perms (role, domain, codes) VALUES ('editor','notes','rwd'),('viewer','notes','r')").run();
  db.prepare("INSERT INTO notes (note_id, date, topic, subtopic, note, copy_in, created_at) VALUES ('N1','2026-12-01','Lake maintenance','Pontoon','Fix, then \"paint\"','a@x.y','2026-12-01')").run();
  db.prepare("INSERT INTO actions (action_id, note_id, action, by_member, by_member_email, by_date, status) VALUES ('A1','N1','Order timber','Sam','sam@x.y','2026-12-20','Open'),('A2','N1','Book working bee','Sam','sam@x.y','2026-12-27','Open')").run();
  return db;
}
const editor = { email: "e@x.y", role: "editor", name: "Ed" };
const calls = [];
const drive = createDrive(async o => {
  calls.push(o);
  if (o.method === "GET") return { files: [{ id: "f1", name: "Minutes Nov.pdf", mimeType: "application/pdf", webViewLink: "https://drive/f1", modifiedTime: "2026-11-30T00:00:00Z" }] };
  return { id: "S1", webViewLink: "https://docs.google.com/spreadsheets/d/S1/edit" };
});
const mk = (db, extra = {}) => { const sent = []; return { db, user: editor, config: {}, drive, sent, mail: { send: async m => { if (/fail/.test(m.to)) throw new Error("550"); sent.push(m); } }, ...extra }; };

test("notes: Drive search returns name, link and type; blank search returns nothing; viewers can read", async () => {
  const db = seed();
  const r = await forward({ target: "notes", body: { action: "drivesearch", q: "Minutes" } }, mk(db, { user: { email: "v@x.y", role: "viewer" } }));
  assert.deepEqual(r.files[0], { id: "f1", name: "Minutes Nov.pdf", url: "https://drive/f1", mimeType: "application/pdf", modifiedTime: "2026-11-30T00:00:00Z" });
  assert.match(calls[0].params.q, /name contains 'Minutes'/);
  assert.deepEqual((await N.drivesearch({ q: " " }, mk(db))).files, []);
  assert.equal((await N.drivesearch({ q: "x" }, mk(db, { user: { email: "n@x.y", role: "nobody" } }))).success, false);
});

test("notes: export builds one Google Sheet (CSV converted) with the note, then its actions", async () => {
  const db = seed(), c = mk(db);
  const r = await N.exportNoteSheet({ noteId: "N1", folderId: "FOLD" }, c);
  assert.equal(r.success, true); assert.equal(r.spreadsheetId, "S1"); assert.match(r.url, /spreadsheets/);
  const post = calls.filter(x => x.method === "POST").pop(), body = post.data.toString();
  assert.match(body, /"mimeType":"application\/vnd.google-apps.spreadsheet"/); assert.match(body, /"parents":\["FOLD"\]/);
  assert.match(body, /Topic,Lake maintenance/); assert.match(body, /"Fix, then ""paint"""/); assert.match(body, /A2,Book working bee,2026-12-27,Sam,sam@x.y,Open/);
  assert.match((await N.exportNoteSheet({ noteId: "NOPE" }, c)).error, /Note not found/);
  assert.match((await N.exportNoteSheet({}, c)).error, /Missing noteId/);
});

test("notes: action emails go one per person, HTML escaped, failures reported, audited", async () => {
  const db = seed(), c = mk(db);
  const r = await N.sendActionEmails({ noteId: "N1", topic: "Lake <maintenance>", date: "2026-12-01", noteLink: "https://smmc/notes.html?note=N1",
    recipients: [{ email: "sam@x.y", name: "Sam", actions: [{ action: "Order timber", byDate: "2026-12-20" }, { action: "Book <b>working</b> bee", byDate: "2026-12-27" }] }, { email: "fail@x.y", name: "F", actions: [] }, { email: "", name: "none" }] }, c);
  assert.equal(r.sent, 1); assert.equal(r.errors.length, 1);
  assert.match(c.sent[0].subject, /^\[SMMC\] Action assigned - Lake <maintenance> \(/); assert.match(c.sent[0].html, /Lake &lt;maintenance&gt;/); assert.match(c.sent[0].html, /Book &lt;b&gt;working/);
  assert.match(c.sent[0].html, /20 Dec 2026/); assert.match(c.sent[0].text, /Order timber - due 20 Dec 2026/);
  assert.equal(db.prepare("SELECT count(*) n FROM audit_log WHERE domain='notes' AND action='email'").get().n, 2);
  assert.equal((await N.sendActionEmails({ recipients: [{ email: "a@x.y", actions: [] }] }, mk(db, { mail: undefined }))).success, false);
  assert.equal((await N.sendActionEmails({ recipients: [] }, c)).sent, 0);
});
