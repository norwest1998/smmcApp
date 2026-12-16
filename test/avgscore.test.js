const test = require("node:test");
const assert = require("node:assert");
const { openDb } = require("../src/db");
const A = require("../src/avgscore");
const H = require("../src/handlers/avgscore");

function seed() {
  const db = openDb(":memory:");
  db.prepare("INSERT INTO roles (role, label, rank, active) VALUES ('viewer','Viewer',1,1),('admin','Admin',3,1)").run();
  db.prepare("INSERT INTO role_perms (role, domain, codes) VALUES ('viewer','requests','rw'),('admin','requests','rwd')").run();
  db.prepare("INSERT INTO members (id, active, member_name, email) VALUES ('M1','TRUE','Graham Brown','gb@x.y')").run();
  db.prepare("INSERT INTO class_members (boat_id, active, member, class, sail_no) VALUES ('B1','TRUE','Graham Brown','Soling','AUS 07'),('B2','TRUE','Pat Morrish','Soling','')").run();
  return db;
}
const req = (db, id, name, boat, conf, status = "Pending") => db.prepare(`INSERT INTO avg_score_requests (request_id, member_name, member_email, boat_id, date, class, regatta_type, event_name, conflicting_regatta, conf_reg_id, status)
  VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(id, name, name.split(" ")[0].toLowerCase() + "@x.y", boat, "2026-12-05", "Soling", "Club Race", "Club Race 5", "State Titles", conf, status);
const results = [{ compname: "G. Brown", compsailno: "AUS7", comppos: 2 }, { compname: "Zed Other", compsailno: "12", comppos: 1 }];
const mkctx = (db, extra = {}) => { const sent = []; return { db, user: { email: "a@x.y", role: "admin" }, config: {}, sent, mail: { send: async m => sent.push(m) },
  fetch: async url => ({ status: 200, text: async () => JSON.stringify({ ok: true, results: /eventid=E1/.test(url) ? results : [] }) }), ...extra }; };

test("average score: names match on initial and surname, sails with or without a prefix digit", () => {
  assert.equal(A.inResults("Graham Brown", "7", results).comppos, 2);
  assert.equal(A.inResults("Graham Brown", "9", results), null);
  assert.equal(A.inResults("Tom Brown", "7", [{ compname: "Graham Brown", compsailno: "7" }]), null);   // other first initial
  assert.equal(A.inResults("P. Morrish", "17", [{ compname: "Pat Morrish", compsailno: "AUS 117" }]).compname, "Pat Morrish");
  assert.deepEqual([1, 2, 3, 4, 11, 12, 21, 22].map(A.ordinal), ["1st", "2nd", "3rd", "4th", "11th", "12th", "21st", "22nd"]);
});

test("average score: pending requests are approved when listed, rejected when not, with the template email", async () => {
  const db = seed(), c = mkctx(db);
  db.prepare("INSERT INTO signatures (signature_id, name, body) VALUES ('TMUQJWSNDGMAC','Race Sec','<p>-- Race Secretary</p>')").run();
  req(db, "R1", "Graham Brown", "B1", "E1"); req(db, "R2", "Graham Brown", "B1", "E2"); req(db, "R3", "Pat Morrish", "B2", "E1");
  req(db, "R4", "Graham Brown", "B1", ""); req(db, "R5", "Graham Brown", "B1", "E1", "Approved");
  const dry = await A.processPending(c, true);
  assert.deepEqual(dry.map(d => d.outcome.split(" (")[0]), ["WOULD APPROVE", "SKIPPED: results not available", "SKIPPED: no SailNo for BoatID", "SKIPPED: no ConfRegID"]);
  assert.equal(c.sent.length, 0); assert.equal(db.prepare("SELECT count(*) n FROM avg_score_requests WHERE status='Pending'").get().n, 4);
  const real = await A.processPending(c);
  assert.deepEqual(real.map(d => d.outcome), ["APPROVED", "SKIPPED: results not available", "SKIPPED: no SailNo for BoatID", "SKIPPED: no ConfRegID"]);
  assert.equal(c.sent.length, 1);
  assert.match(c.sent[0].subject, /^FYI Average Score Request - Club Race 5$/); assert.match(c.sent[0].html, /approved/); assert.match(c.sent[0].html, /<b>2nd<\/b> place in the <b>State Titles<\/b>/);
  assert.match(c.sent[0].html, /Race Secretary/); assert.match(c.sent[0].html, /2026\/12\/05/);
  const r1 = db.prepare("SELECT * FROM avg_score_requests WHERE request_id='R1'").get();
  assert.equal(r1.status, "Approved"); assert.equal(r1.decision_by, "Auto"); assert.ok(r1.email_sent);
});

test("average score: a listed-nowhere member is rejected with a reason; email failure leaves it pending", async () => {
  const db = seed();
  req(db, "R1", "Graham Brown", "B1", "E3");
  const c = mkctx(db, { fetch: async () => ({ status: 200, text: async () => JSON.stringify({ ok: true, results: [{ compname: "Zed Other", compsailno: "12", comppos: 1 }] }) }) });
  const bad = await A.processPending({ ...c, mail: { send: async () => { throw new Error("550"); } } });
  assert.match(bad[0].outcome, /email failed/); assert.equal(db.prepare("SELECT status FROM avg_score_requests").get().status, "Pending");
  const ok = await A.processPending(c);
  assert.equal(ok[0].outcome, "REJECTED"); const r = db.prepare("SELECT * FROM avg_score_requests").get();
  assert.equal(r.status, "Rejected"); assert.equal(r.rejected_reason, "Not listed in published results for State Titles"); assert.match(c.sent[0].html, /declined/);
});

test("average score: a member's request is stored with the email on file, limited to 5 an hour, formulas neutralised", () => {
  A._tries.clear();
  const db = seed(), c = { db, user: { email: "gb@x.y", role: "viewer" } };
  const row = (i, extra = {}) => ({ rowData: { requestId: "Q" + i, memberName: "Graham Brown", boatId: "B1", eventId: "EV1", eventDate: "2026-12-05", boatClass: "Soling", regattaType: "Club Race", eventName: "Race", conflictingRegatta: "State", confRegId: "E1", status: "Pending", ...extra } });
  const r = H.appendAvgScrReq(row(1, { eventName: "=HYPERLINK()" }), c);
  assert.equal(r.status, "success");
  const s = db.prepare("SELECT * FROM avg_score_requests").get();
  assert.equal(s.member_email, "gb@x.y"); assert.equal(s.event_name, "'=HYPERLINK()"); assert.equal(s.status, "Pending");
  assert.match(H.appendAvgScrReq({ rowData: { memberName: "Nobody" } }, c).error, /No valid email/);
  assert.match(H.appendAvgScrReq(row(9, { eventName: "x".repeat(201) }), c).error, /too long/);
  for (let i = 2; i <= 5; i++) assert.equal(H.appendAvgScrReq(row(i), c).status, "success");
  assert.match(H.appendAvgScrReq(row(6), c).error, /Too many/);
  assert.equal(H.appendAvgScrReq(row(7), { db, user: { email: "n@x.y", role: "nobody" } }).success, false);
});
