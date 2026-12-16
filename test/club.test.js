const test = require("node:test");
const assert = require("node:assert");
const express = require("express");
const { openDb } = require("../src/db");
const club = require("../src/club");
const H = require("../src/handlers/clubManagement");
const { createMemberUpdate } = require("../src/member-update");

const cfg = { publicUrl: "https://smmc.test", financialYearEnd: "2027-06-30", annualFee: 100, nswryaFee: 20, bankDetails: "BSB 1", renewByDate: "2026-09-01", gracePeriodDays: 30, geminiApiKey: "k", geminiModel: "m" };
function seed() {
  const db = openDb(":memory:");
  db.prepare("INSERT INTO roles (role, label, rank, active) VALUES ('committee','Committee',2,1),('viewer','Viewer',1,1)").run();
  db.prepare("INSERT INTO role_perms (role, domain, codes) VALUES ('committee','members','rw'),('viewer','members','r')").run();
  const ins = db.prepare("INSERT INTO members (id, active, member_name, membership, end_date, paid_up, email) VALUES (?,?,?,?,?,?,?)");
  ins.run("M1", "TRUE", "Ann Able", "Full", "2026-06-30", "FALSE", "ann@x.y");
  ins.run("M2", "TRUE", "Bob Best", "Affiliate", "2026-06-30", "FALSE", "bob@x.y");
  ins.run("M3", "FALSE", "Cy Gone", "Full", "2025-06-30", "FALSE", "cy@x.y");
  db.prepare("INSERT INTO classes (class_id, class_name) VALUES ('C1','Soling'),('C2','DF65')").run();
  db.prepare("INSERT INTO class_members (boat_id, active, member, class, sail_no) VALUES ('1','TRUE','Ann Able','Soling','7'),('2','TRUE','Bob Best','DF65','9')").run();
  return db;
}
const mkctx = (db, extra = {}) => { const sent = []; return { db, config: cfg, user: { email: "c@x.y", role: "committee" }, sent, mail: { send: async m => sent.push(m) }, ...extra }; };

test("club: markPaid by row extends to year end, emails a receipt and tracks it", async () => {
  const db = seed(), c = mkctx(db);
  const r = await H.markPaid({ row: 2, isPaid: true }, c);
  assert.equal(r.success, true); assert.match(r.message, /Ann Able/);
  const m = db.prepare("SELECT * FROM members WHERE id='M1'").get();
  assert.deepEqual([m.active, m.end_date, m.paid_up], ["TRUE", "2027-06-30", "TRUE"]);
  assert.equal(c.sent.length, 1); assert.match(c.sent[0].html, /30\/06\/2027/);
  assert.equal(db.prepare("SELECT email_status s FROM member_tracking").get().s, "Receipt Sent");
  assert.equal((await H.markPaid({ row: 99 }, c)).error.includes("not found"), true);
  assert.match((await H.markPaid({ row: 2 }, mkctx(db, { user: { email: "v@x.y", role: "viewer" } }))).error, /./);   // read-only role refused
});

test("club: batch paid and unpaid", async () => {
  const db = seed(), c = mkctx(db);
  const r = await H.updatePaidBatch({ updates: [{ row: 2, isPaid: true }, { row: 3, isPaid: false }, { row: 40, isPaid: true }] }, c);
  assert.equal(r.count, 2); assert.equal(c.sent.length, 1);
  assert.equal(db.prepare("SELECT paid_up p FROM members WHERE id='M2'").get().p, "FALSE");
  assert.equal(db.prepare("SELECT active a FROM members WHERE id='M2'").get().a, "FALSE");
});

test("club: update requests and renewals go to active members with a personal link", async () => {
  const db = seed(), c = mkctx(db);
  assert.equal((await H.sendUpdateRequest({ row: 3 }, c)).status, "success");
  assert.match(c.sent[0].html, /https:\/\/smmc\.test\/member-update\?id=[0-9a-f]{32}/);
  const r = await H.sendRenewals({}, mkctx(db)); assert.equal(r.sent, 2);
  const c2 = mkctx(db); await H.requestAllUpdates({}, c2);
  assert.equal(c2.sent.length, 2); assert.doesNotMatch(c2.sent[0].text, /renewal/);
  const c3 = mkctx(db); await H.sendRenewals({}, c3);
  assert.match(c3.sent[0].text, /\$120/); assert.match(c3.sent[1].text, /\$100/);   // Full pays the NSWRYA fee too
  assert.equal(db.prepare("SELECT count(*) n FROM member_tracking").get().n, 7);
});

test("club: member editor updates and reset of expired memberships", async () => {
  const db = seed(), c = mkctx(db);
  await H.updateMember({ row: 3, updatedData: { name: "Bob Best", status: true, phone: "0400", isPaid: false, suburb: "Manly" } }, c);
  const m = db.prepare("SELECT * FROM members WHERE id='M2'").get();
  assert.deepEqual([m.active, m.phone, m.suburb, m.paid_up, m.email], ["TRUE", "0400", "Manly", "FALSE", "bob@x.y"]);
  assert.deepEqual(club.resetMemberships(c, new Date("2026-09-15")), []);          // inside the grace period
  const names = club.resetMemberships(c, new Date("2026-12-01"));
  assert.deepEqual(names.sort(), ["Ann Able", "Bob Best"]);
  assert.equal(db.prepare("SELECT count(*) n FROM members WHERE active='TRUE'").get().n, 0);
});

test("club: query asks Gemini with the member list and returns its answer", async () => {
  const db = seed(); let seen;
  const c = mkctx(db, { fetch: async (url, o) => { seen = { url, body: JSON.parse(o.body) }; return { text: async () => JSON.stringify({ candidates: [{ content: { parts: [{ text: "[]" }] } }] }) }; } });
  const r = await H.query({ query: "Soling sailors" }, c);
  assert.equal(r.message, "[]"); assert.match(seen.url, /models\/m:generateContent\?key=k/);
  assert.match(seen.body.contents[0].parts[0].text, /"classesSailed":\["Soling"\]/);
  const bad = await H.query({ query: "x" }, mkctx(db, { config: { ...cfg, geminiApiKey: "" } }));
  assert.match(bad.error, /GEMINI_API_KEY/);
});

test("club: the member update page reads and saves only that member's records", async () => {
  const db = seed(), c = mkctx(db);
  await H.sendUpdateRequest({ row: 2 }, c);
  const code = db.prepare("SELECT code FROM member_tracking").get().code;
  const d = club.getInitialData(db, code);
  assert.equal(d.status, "Success"); assert.equal(d.boats.length, 1); assert.deepEqual(d.classes, ["Soling", "DF65"]);
  assert.equal(club.getInitialData(db, "nope").status, "Error");
  const own = d.boats[0]._rowNum, other = db.prepare("SELECT rowid r FROM class_members WHERE boat_id='2'").get().r;
  const res = club.processForm(db, { hexCode: code, m_Phone: "0411", "m_Address Line": "1 Sea St", b_row_0: String(own), b_SailNo_0: "77", b_Active_0: "on", b_row_1: String(other), b_SailNo_1: "HACK" });
  assert.equal(res, "Success");
  assert.equal(db.prepare("SELECT phone p FROM members WHERE id='M1'").get().p, "0411");
  assert.equal(db.prepare("SELECT sail_no s FROM class_members WHERE boat_id='1'").get().s, "77");
  assert.equal(db.prepare("SELECT sail_no s FROM class_members WHERE boat_id='2'").get().s, "9");   // someone else's boat untouched
  assert.equal(db.prepare("SELECT email_status s FROM member_tracking WHERE code = ?").get(code).s, "Updated");
  assert.equal(club.processForm(db, { hexCode: "bad" }), "Error: Session Expired");
  const added = club.addNewBoat(db, { hexCode: code, new_Class: "DF65", new_SailNo: "5", new_GH: true });
  assert.equal(added.status, "Success"); assert.equal(added.boats.length, 2);
  assert.equal(db.prepare("SELECT boat_id b FROM class_members WHERE sail_no='5'").get().b, "3");
});

test("club: member update page routes serve the page and answer the shim", async () => {
  const db = seed(), c = mkctx(db);
  await H.sendUpdateRequest({ row: 2 }, c);
  const code = db.prepare("SELECT code FROM member_tracking").get().code;
  const app = express(); app.use("/member-update", createMemberUpdate({ db }));
  const srv = app.listen(0); const base = `http://localhost:${srv.address().port}/member-update`;
  try {
    assert.equal((await fetch(base)).status, 400);
    const page = await fetch(base + "?id=" + code); assert.equal(page.status, 200); assert.match(await page.text(), /google\.script/);
    const r = await (await fetch(base + "/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "getInitialData", arg: code }) })).json();
    assert.equal(r.result.member.MemberName, "Ann Able");
  } finally { srv.close(); }
});
