const test = require("node:test");
const assert = require("node:assert");
const { openDb } = require("../src/db");
const E = require("../src/email");
const R = require("../src/replies");
const H = require("../src/handlers/email");
const imap = require("../src/imap");

const config = { imapUser: "club@smmc.test", mailDomain: "smmc.test" };
function seed() {
  const db = openDb(":memory:");
  db.prepare("INSERT INTO roles (role, label, rank, active) VALUES ('committee','Committee',2,1)").run();
  db.prepare("INSERT INTO role_perms (role, domain, codes) VALUES ('committee','tracking','rw')").run();
  const t = db.prepare(`INSERT INTO email_tracking (batch_key, contact_name, email_status, "key", date_sent, recipient_email, reply_expected, open_count) VALUES (?,?,?,?,?,?,?,0)`);
  t.run("B1", "Ann", "Sent", "k1", "2026-12-01T00:00:00.000Z", "ann@x.y", "Yes");
  t.run("B1", "Bob", "Sent", "k2", "2026-12-01T00:00:00.000Z", "bob@x.y", "Yes");
  t.run("B1", "Cy", "Sent", "k3", "2026-12-01T00:00:00.000Z", "cy@x.y", "No");
  return db;
}

test("replies: every send carries a Message-ID made from its tracking key", async () => {
  const sent = [], db = seed();
  const out = await E.deliver({ db, config, mail: { send: async m => sent.push(m) } }, { batchKey: "B2", subject: "S", body: "<p>x</p>", recipients: [{ email: "a@x.y", name: "A", key: "kk" }], noPixel: true });
  assert.equal(sent[0].messageId, "<kk@smmc.test>"); assert.equal(out[0].threadId, "<kk@smmc.test>");
});

test("replies: a message that refers to the sent id marks the recipient Responded, with the time taken", async () => {
  const db = seed(), seen = [];
  const read = async since => { seen.push(since); return [
    { from: "ann@x.y", date: new Date("2026-12-03T12:00:00Z"), subject: "Re: S", refs: ["<other@x>", "<k1@smmc.test>"] },
    { from: "club@smmc.test", date: new Date("2026-12-04T00:00:00Z"), subject: "Re: S", refs: ["<k2@smmc.test>"] },     // our own message does not count
    { from: "cy@x.y", date: new Date("2026-12-04T00:00:00Z"), subject: "Re: S", refs: ["<k3@smmc.test>"] }] };           // Cy was not asked to reply
  const r = await R.checkReplies({ db, config }, read);
  assert.deepEqual(r, { checked: 2, responded: 1 });
  const a = db.prepare(`SELECT * FROM email_tracking WHERE "key"='k1'`).get();
  assert.deepEqual([a.email_status, a.response_days, a.response_time], ["Responded", "2.5", "2026-12-03 12:00"]);
  assert.equal(db.prepare(`SELECT email_status s FROM email_tracking WHERE "key"='k2'`).get().s, "Sent");
  assert.ok(seen[0] < new Date("2026-12-01T00:00:00Z"));
  assert.equal(db.prepare("SELECT count(*) n FROM audit_log WHERE action = 'email' AND new_value = 'Responded'").get().n, 1);
  assert.deepEqual(await R.checkReplies({ db, config }, async () => []), { checked: 1, responded: 0 });                 // Ann is not checked twice
});

test("replies: the gateway action needs write access and says plainly when IMAP is not set up", async () => {
  const db = seed(), user = { email: "c@x.y", role: "committee" };
  const ok = await H.checkReplies({}, { db, config, user, readMail: async () => [] }); assert.equal(ok.success, true); assert.equal(ok.checked, 2);
  const off = await H.checkReplies({}, { db, config, user }); assert.match(off.error, /IMAP_HOST/);
  assert.match((await H.checkReplies({}, { db, config, user: { email: "v@x.y", role: "nobody" } })).error, /./);
});

test("replies: IMAP header parsing finds ids in folded References headers", () => {
  const h = "References: <a@x>\r\n <b@x>\r\nIn-Reply-To: <b@x>\r\n";
  assert.deepEqual(imap.ids(imap.headerOf(h, "references")), ["<a@x>", "<b@x>"]); assert.deepEqual(imap.ids(imap.headerOf(h, "in-reply-to")), ["<b@x>"]);
});
