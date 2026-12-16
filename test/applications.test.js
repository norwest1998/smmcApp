const test = require("node:test");
const assert = require("node:assert");
const express = require("express");
const { openDb } = require("../src/db");
const A = require("../src/applications");
const { createApplicationsWeb } = require("../src/applications-web");
const H = require("../src/handlers/applications");

const cfg = { publicUrl: "https://smmc.test", tokenSecret: "s3cret", financialYearEnd: "2027-06-30", annualFee: 100, nswryaFee: 20, joiningFee: 10, club: { whatsApp: "wa", facebook: "fb", website: "web" }, loginUrl: "" };
function seed() {
  const db = openDb(":memory:");
  const m = db.prepare("INSERT INTO members (id, active, member_name, membership, email) VALUES (?,?,?,?,?)");
  m.run("1", "TRUE", "Ann Able", "Full", "ann@x.y"); m.run("2", "TRUE", "Bob Best", "Full", "bob@x.y"); m.run("3", "TRUE", "Cy Cox", "Full", "cy@x.y"); m.run("4", "FALSE", "Gone Guy", "Full", "g@x.y");
  const c = db.prepare("INSERT INTO committee (role, member, email, notify_member_application, approve_member_application) VALUES (?,?,?,?,?)");
  c.run("President", "Ann Able", "ann@x.y", "TRUE", "TRUE"); c.run("Treasurer", "Bob Best", "bob@x.y", "TRUE", "TRUE"); c.run("Member", "Cy Cox", "cy@x.y", "FALSE", "FALSE");
  db.prepare("INSERT INTO classes (class_id, class_name) VALUES ('1','Soling')").run();
  db.prepare("INSERT INTO roles (role, label, rank, active) VALUES ('admin','Admin',3,1),('viewer','Viewer',1,1)").run();
  return db;
}
const mk = db => { const sent = []; return { db, config: cfg, sent, user: { email: "a@x.y", role: "admin" }, mail: { send: async m => sent.push(m) } }; };
const tokenIn = m => decodeURIComponent((String(m.text || m.html).match(/token=([^&"\s<]+)/) || [])[1] || "");
const lastTo = (c, to, subj = /./) => [...c.sent].reverse().find(m => m.to === to && subj.test(m.subject));
const form = { firstName: "Dee", surname: "New", email: "dee@x.y", address: "1 Sea St", city: "Manly", pCode: "2095", phone: "0412345678", eContact: "Mum", eContactPh: "0299998888",
  membershipType: "Full Membership", currentClub: "None", nominator: "Ann Able", seconder: "Cy Cox", disclaimer: true, boats: [{ boatClass: "DF65" }, { boatClass: "soling" }] };

test("applications: submit validates, stores the row, learns new classes and asks both supporters", async () => {
  const db = seed(), c = mk(db);
  const bad = await A.submitApplication(c, { ...form, seconder: "Ann Able" }); assert.equal(bad.success, false); assert.match(bad.message, /different/);
  assert.match((await A.submitApplication(c, { ...form, nominator: "Gone Guy" })).message, /not an active/);
  const r = await A.submitApplication(c, form); assert.equal(r.success, true);
  const a = db.prepare("SELECT * FROM applications").get();
  assert.equal(a.status, "Received"); assert.equal(a.email_address, "dee@x.y");
  assert.deepEqual(db.prepare("SELECT class_name n FROM classes ORDER BY rowid").all().map(x => x.n), ["Soling", "DF65"]);
  assert.deepEqual(c.sent.map(m => m.to).sort(), ["ann@x.y", "cy@x.y"]);
  assert.match(c.sent[0].html, /https:\/\/smmc\.test\/apply\?token=/);
  assert.equal(db.prepare("SELECT count(*) n FROM application_tokens").get().n, 2);
});

test("applications: nominate, second, vote, revote, approve, pay: the whole path", async () => {
  const db = seed(), c = mk(db);
  await A.submitApplication(c, form);
  const rowId = db.prepare("SELECT row_id r FROM applications").get().r;
  await A.handleNomination(c, { token: tokenIn(lastTo(c, "ann@x.y")), agree: "yes", comments: "Great sailor" });
  assert.equal(db.prepare("SELECT status s FROM applications").get().s, "In Progress");
  const replay = await A.handleNomination(c, { token: tokenIn(lastTo(c, "ann@x.y")), agree: "yes" }); assert.match(replay, /already used/);
  c.sent.length = 0;
  await A.handleNomination(c, { token: db.prepare("SELECT token t FROM application_tokens WHERE type='Seconding'").get().t, agree: "yes", comments: "Fine" });
  let a = A.byRowId(db, rowId); assert.equal(a.status, "Awaiting Approval");
  assert.match(a.comments, /Nominator: Great sailor/); assert.match(a.comments, /Seconder: Fine/);
  assert.deepEqual(c.sent.filter(m => /awaiting your vote/.test(m.subject)).map(m => m.to).sort(), ["ann@x.y", "bob@x.y"]);   // the two approvers
  assert.equal(c.sent.filter(m => /Ready for Review/.test(m.subject)).length, 2);                                              // the two notified

  const vote = (to, v, why) => A.handleVote(c, { token: tokenIn(lastTo(c, to, /vote|deliberation/)), vote: v, rejectionReason: why });
  assert.match(await vote("ann@x.y", "approve"), /recorded/);
  await vote("bob@x.y", "reject", "Not convinced");
  a = A.byRowId(db, rowId);
  assert.equal(a.status, "In Deliberation"); assert.equal(a.votes_for, null); 
  assert.equal(c.sent.filter(m => /deliberation/.test(m.subject)).length, 2);
  await vote("ann@x.y", "approve"); await vote("bob@x.y", "approve");
  a = A.byRowId(db, rowId);
  assert.equal(a.status, "Awaiting Payment"); assert.equal(a.membership_approved, "TRUE");
  const ok = lastTo(c, "dee@x.y"); assert.match(ok.subject, /approved/); assert.match(ok.html, /\$130\.00/); assert.match(ok.html, /Joining fee: \$10\.00/);
  const pay = lastTo(c, "bob@x.y"); assert.match(pay.subject, /Payment Expected/);
  assert.match(A.confirmNewMemberPayment(c, "bad"), /invalid/);
  assert.match(A.confirmNewMemberPayment(c, tokenIn(pay)), /Payment recorded. Dee New is now member no. 5/);
  const m = db.prepare("SELECT * FROM members WHERE id='5'").get();
  assert.deepEqual([m.member_name, m.membership, m.paid_up, m.end_date, m.phone, m.suburb], ["Dee New", "Full", "TRUE", "2027-06-30", "0412 345 678", "Manly"]);
  assert.equal(db.prepare("SELECT role r FROM users WHERE email='dee@x.y'").get().r, "viewer");
  assert.equal(A.byRowId(db, rowId).status, "Processed");
  assert.match(A.confirmNewMemberPayment(c, tokenIn(pay)), /invalid/);
});

test("applications: one rejection in the revote declines, one rejection sends a decline email", async () => {
  const db = seed(), c = mk(db);
  await A.submitApplication(c, form);
  const rowId = db.prepare("SELECT row_id r FROM applications").get().r;
  db.prepare("UPDATE applications SET status='In Deliberation', nomination_date='x', seconders_nomination_date='y' WHERE row_id=?").run(rowId);
  db.prepare("INSERT INTO application_tokens (token,type,committee,row_index,used,expiry) VALUES ('tv','vote','Bob Best',?, 'FALSE', '2999-01-01')").run(rowId);
  await A.handleVote(c, { token: "tv", vote: "reject", rejectionReason: "No" });
  assert.equal(A.byRowId(db, rowId).status, "Processed");
  assert.match(lastTo(c, "dee@x.y").subject, /Rejected/);
});

test("applications: a declined supporter is replaced by the applicant, or the application is cancelled after 7 days", async () => {
  const db = seed(), c = mk(db);
  await A.submitApplication(c, form);
  const rowId = db.prepare("SELECT row_id r FROM applications").get().r;
  await A.handleNomination(c, { token: tokenIn(lastTo(c, "ann@x.y")), agree: "no", comments: "Not sure" });
  assert.equal(A.byRowId(db, rowId).status, "Nomination Declined");
  const rs = tokenIn(lastTo(c, "dee@x.y"));
  assert.match(await A.handleResubmit(c, { token: rs, member: "Gone Guy" }), /not an active/);
  assert.match(await A.handleResubmit(c, { token: rs, member: "Cy Cox" }), /different/);
  assert.match(await A.handleResubmit(c, { token: rs, member: "Bob Best" }), /Thank you. Bob Best has been asked/);
  assert.equal(A.byRowId(db, rowId).nominating_member_name, "Bob Best"); assert.equal(A.byRowId(db, rowId).status, "Received");
  assert.ok(lastTo(c, "bob@x.y"));
  // second decline, left unanswered
  await A.handleNomination(c, { token: tokenIn(lastTo(c, "bob@x.y")), agree: "no" });
  assert.equal(A.byRowId(db, rowId).status, "Nomination Declined");
  const out = await A.runDue(c, new Date(Date.now() + 8 * 864e5));
  assert.equal(out.cancelled, 1); assert.equal(A.byRowId(db, rowId).status, "Cancelled");
  assert.match(lastTo(c, "dee@x.y").subject, /cancelled/);
});

test("applications: unpaid approvals expire and stalled applications remind the notified committee", async () => {
  const db = seed(), c = mk(db);
  await A.submitApplication(c, form);
  const rowId = db.prepare("SELECT row_id r FROM applications").get().r;
  c.sent.length = 0;
  const r1 = await A.runDue(c, new Date(Date.now() + 3 * 864e5));
  assert.equal(r1.reminded, 1); assert.deepEqual(c.sent.map(m => m.to).sort(), ["ann@x.y", "bob@x.y"]);
  db.prepare("UPDATE applications SET status='Awaiting Payment', reminder_date='2000-01-01 00:00' WHERE row_id=?").run(rowId);
  assert.equal((await A.runDue(c)).expired, 1); assert.equal(A.byRowId(db, rowId).status, "Expired");
});

test("applications: committee view links are signed, expire and need a committee email", () => {
  const db = seed(), t = A.viewToken(cfg, "ann@x.y", "r1");
  const v = A.readViewToken(cfg, t); assert.equal(v.rowId, "r1"); assert.equal(v.email, "ann@x.y");
  assert.equal(A.readViewToken({ tokenSecret: "other" }, t), null); assert.equal(A.readViewToken(cfg, t + "x"), null);
  assert.equal(A.isCommitteeEmail(db, "ANN@x.y"), true); assert.equal(A.isCommitteeEmail(db, "z@x.y"), false);
});

test("applications: the public routes serve the form, the token forms and the committee details", async () => {
  const db = seed(), c = mk(db);
  const app = express(); app.set("trust proxy", true); app.use("/apply", createApplicationsWeb({ db, config: cfg, mail: c.mail }));
  const srv = app.listen(0), base = `http://localhost:${srv.address().port}/apply`;
  const api = (action, arg) => fetch(base + "/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, arg }) }).then(r => r.json());
  try {
    assert.match(await (await fetch(base)).text(), /Membership Application/);
    assert.deepEqual((await api("getMembersList")).result, ["Ann Able", "Bob Best", "Cy Cox"]);
    const sub = await api("submitApplication", form); assert.equal(sub.result.success, true);
    const t = tokenIn(lastTo(c, "ann@x.y")), page = await (await fetch(base + "?token=" + encodeURIComponent(t))).text();
    assert.match(page, /Dee New/); assert.match(page, /Ann Able/); assert.doesNotMatch(page, /\{\{/);
    assert.match((await api("handleNomination", { token: t, agree: "yes", comments: "ok" })).result, /Thank you/);
    assert.match(await (await fetch(base + "?token=" + encodeURIComponent(t))).text(), /already been used|Invalid/);
    const rowId = db.prepare("SELECT row_id r FROM applications").get().r;
    const view = await (await fetch(base + "?token=" + encodeURIComponent(A.viewToken(cfg, "ann@x.y", rowId)))).text();
    assert.match(view, /Dee New/); assert.match(view, /Activity Log/);
    assert.match(await (await fetch(base + "?token=" + encodeURIComponent(A.viewToken(cfg, "zz@x.y", rowId)))).text(), /committee members only/);
    for (let i = 0; i < 4; i++) await api("submitApplication", { ...form, email: `d${i}@x.y` });                     // five an hour from one address
    assert.match((await api("submitApplication", form)).result.message, /Too many/);
  } finally { srv.close(); }
});

test("applications: gateway handlers re-evaluate by hand and need the right access", async () => {
  const db = seed(), c = mk(db);
  db.prepare("INSERT INTO role_perms (role, domain, codes) VALUES ('admin','apps','rwd'),('viewer','apps','r')").run();
  await A.submitApplication(c, form);
  const rowId = db.prepare("SELECT row_id r FROM applications").get().r;
  db.prepare("UPDATE applications SET nomination_date='2026-12-01 10:00', seconders_nomination_date='2026-12-01 11:00' WHERE row_id=?").run(rowId);
  const r = await H.processApplication({ rowId }, c); assert.equal(r.status, "Awaiting Approval");
  assert.equal(H.applicationDetails({ rowId }, c).details.fullName, "Dee New");
  assert.match((await H.processApplication({ rowId }, { ...c, user: { email: "v@x.y", role: "viewer" } })).error, /./);
});
