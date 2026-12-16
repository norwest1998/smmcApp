const test = require("node:test");
const assert = require("node:assert");
const { openDb } = require("../src/db");
const E = require("../src/handlers/elections");

function setup() {
  const db = openDb(":memory:");
  // real tables from migrations 003 (members, committee, committee_roles)
  const ins = db.prepare("INSERT INTO members (id, active, member_name, email, phone, committee) VALUES (?,?,?,?,?,'FALSE')");
  ["Alice", "Bob", "Carol", "Dan", "Erin", "Frank"].forEach((n, i) => ins.run("M" + i, "Active", n, n.toLowerCase() + "@x.org", "0400" + i));
  ins.run("M9", "Resigned", "Gone", "gone@x.org", "");
  db.prepare(`INSERT INTO committee (role, member, email, phone, notify_member_application, approve_member_application, start_of_term, end_of_term,
    constitutional_office_bearers, committee_id) VALUES ('President','Old Pres','o@x.org','','FALSE','FALSE','2025-01-01','2025-12-31','TRUE','CM1')`).run();
  db.prepare("INSERT INTO committee_roles (id, role, office_bearer, active) VALUES ('R1','President','TRUE','TRUE'),('R2','Treasurer','TRUE','TRUE')").run();
  db.prepare("UPDATE elec_positions SET seats = 1 WHERE position = 'Member'").run();
  const sent = [];
  const mail = { send: async m => { sent.push(m); } };
  const as = (name, role = "member") => (action, p = {}) =>
    E[action]({ ...p }, { db, mail, config: { BALLOT_SALT: "salt", ELECTION_ADMIN_ROLES: "admin" }, user: { email: name.toLowerCase() + "@x.org", name, role } });
  return { db, sent, as };
}
const future = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 16);

async function nominateFull(by, nominee, position, as, secondBy = "Erin") {
  const { id } = await as(by)("nominate", { position, nominee, agree: true });
  assert.ok((await as(nominee)("accept", { id, agree: true })).success);
  assert.ok((await as(secondBy)("second", { id, agree: true })).success);
  return id;
}

test("full election: contested seat, tie, admin tie-break, committee updated", async () => {
  const { db, sent, as } = setup(), admin = as("Frank", "admin");
  assert.ok((await admin("startSeason", { season: "2099", nomCloseAt: future(5), voteCloseAt: future(10), termStart: "2099-01-01", termEnd: "2099-12-31" })).success);
  assert.equal(sent.length, 6, "invites to active members only");

  assert.match((await as("Alice")("nominate", { position: "President", nominee: "Alice", agree: true })).error, /yourself/);
  assert.match((await as("Dan")("nominate", { position: "President", nominee: "Gone", agree: true })).error, /active member/);
  const a = await nominateFull("Dan", "Alice", "President", as);
  const b = await nominateFull("Dan", "Bob", "President", as);
  await nominateFull("Dan", "Carol", "Treasurer", as);
  assert.match((await as("Dan")("nominate", { position: "President", nominee: "Bob", agree: true })).error, /already nominated/);
  assert.match((await as("Dan")("second", { id: a, agree: true })).error, /already been seconded|nominator/);

  assert.equal((await as("Dan")("nomCtx")).board.length, 3);
  assert.match((await as("Dan")("adminCtx")).error, /admins only/);

  assert.ok((await admin("closeNominations")).success);
  let ctx = await as("Dan")("nomCtx");
  assert.equal(ctx.phase, "VOTING");
  assert.deepEqual(ctx.board.filter(r => r.canVote).map(r => r.id).sort(), [a, b].sort());

  assert.ok((await as("Dan")("vote", { id: a, agree: true })).success);
  assert.match((await as("Dan")("vote", { id: a, agree: true })).error, /already voted/);
  assert.match((await as("Dan")("vote", { id: b, agree: true })).error, /already used your 1 vote/);
  assert.ok((await as("Erin")("vote", { id: b, agree: true })).success);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM elec_votes").get().c, 2);

  assert.ok((await admin("closeVoting")).success);
  const ac = await admin("adminCtx");
  assert.equal(ac.election.phase, "REVIEW");
  assert.equal(ac.ties.length, 2);

  assert.ok((await admin("resolveTie", { ids: [a] })).success);
  const fin = await admin("adminCtx");
  assert.equal(fin.election.phase, "FINAL");
  const rows = db.prepare("SELECT role, member FROM committee ORDER BY role").all();
  assert.deepEqual(rows.map(r => r.role + ":" + r.member), ["President:Alice", "Treasurer:Carol"]);
  assert.equal(db.prepare("SELECT committee FROM members WHERE member_name='Alice'").get().committee, "TRUE");
  assert.ok(db.prepare("SELECT count(*) n FROM audit_log WHERE domain = 'elections'").get().n > 0);   // also in the main audit log
  assert.match((await as("Dan")("nominate", { position: "President", nominee: "Bob", agree: true })).error, /closed/);
});

test("all seats unopposed skips voting and finalises", async () => {
  const { db, as } = setup(), admin = as("Frank", "admin");
  await admin("startSeason", { season: "2098", nomCloseAt: future(5), voteCloseAt: future(10), termStart: "2098-01-01", termEnd: "2098-12-31" });
  await nominateFull("Dan", "Alice", "President", as);
  await admin("closeNominations");
  assert.equal((await admin("adminCtx")).election.phase, "FINAL");
  assert.equal(db.prepare("SELECT member FROM committee WHERE role='President'").get().member, "Alice");
});

test("a member who wins a higher seat is skipped for lower ones", async () => {
  const { db, as } = setup(), admin = as("Frank", "admin");
  await admin("startSeason", { season: "2097", nomCloseAt: future(5), voteCloseAt: future(10), termStart: "2097-01-01", termEnd: "2097-12-31" });
  await nominateFull("Dan", "Alice", "President", as);
  await nominateFull("Dan", "Alice", "Treasurer", as);
  await admin("closeNominations");
  const out = db.prepare("SELECT position, outcome FROM elec_results ORDER BY position").all();
  assert.deepEqual(out.map(r => r.position + ":" + r.outcome), ["President:✅ APPOINTED", "Treasurer:➖ HOLDS HIGHER ROLE"]);
});
