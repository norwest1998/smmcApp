const test = require("node:test");
const assert = require("node:assert");
const { openDb } = require("../src/db");
const R = require("../src/rya-members");

const TODAY = "2026-12-23";
function seed(n = 0) {
  const db = openDb(":memory:");
  const add = db.prepare("INSERT INTO members (id, active, member_name, membership, end_date, paid_up, phone, email, address_line, suburb, postcode, home_club, emergency_contact_name, emergency_contact_number) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  add.run("1", "TRUE", "Ann Able", "Full", "2027-06-30", "TRUE", "0400 000 001", " Ann@X.test ", "1 Lake St", "Lakeside", "2000", "", "SECRET NAME", "0499 999 999");
  add.run("2", "TRUE", "Jan van der Berg", "Affiliate", "30/06/2027", "FALSE", "12", "not an email", "", "", "", "Other Club", "", "");
  add.run("3", "FALSE", "Gone Away", "Full", "2027-06-30", "TRUE", "", "", "", "", "", "", "", "");
  add.run("4", "TRUE", "Not Renewed", "Full", "2026-06-30", "TRUE", "", "", "", "", "", "", "", "");
  add.run("5", "TRUE", "Mononym", "Full", "2027-06-30", "TRUE", "", "", "", "", "", "", "", "");
  add.run("6", "TRUE", "Iom Only", "IOM", "2027-06-30", "TRUE", "", "", "", "", "", "", "", "");
  for (let i = 0; i < n; i++) add.run("n" + i, "TRUE", "Extra Person" + i, "Full", "2027-06-30", "TRUE", "", "", "", "", "", "", "", "");
  return db;
}
/** Stands in for the Feed: accepts every row, unless reply says otherwise. */
function ctx(db, reply) {
  const calls = [];
  return { db, calls, wait: 0, config: { ryaFeedUrl: "https://feed.test/v1/", ryaFeedKey: "k" }, fetch: async (url, o) => {
    const body = o.body && JSON.parse(o.body); calls.push({ url, o, body });
    const r = (reply && reply(url, body, calls.length)) || (url.includes("/status") ? { body: { as_of: "2026-12-23T01:00:00Z", memberships: [] } }
      : { body: { results: body.rows.map(x => ({ ext_id: x.ext_id, status: "created", membership_status: x.deleted ? "lapsed" : "pending" })) } });
    return { status: r.status || 200, json: async () => r.body };
  } };
}
const rowsOf = c => c.calls.filter(x => x.body).flatMap(x => x.body.rows);

test("seasons run July to June", () => {
  assert.deepEqual(R.seasonOf("2027-06-30"), { label: "2026-27", start: "2026-07-01" });
  assert.equal(R.seasonOf("2099-07-01").label, "2099-00");
});
test("names split on the family name, keeping van der and the like", () => {
  assert.deepEqual(R.splitName("Jan van der Berg"), { given_name: "Jan", family_name: "van der Berg" });
  assert.deepEqual(R.splitName(" Mary Ann  Smith "), { given_name: "Mary Ann", family_name: "Smith" });
  assert.deepEqual(R.splitName("Van Morrison"), { given_name: "Van", family_name: "Morrison" });
  assert.equal(R.splitName("Mononym"), null);
});
test("only current members are planned, unusable details are left out, and unclear ones are listed", () => {
  const p = R.plan(seed(), TODAY);
  assert.deepEqual(p.send, [
    { ext_id: "1", season: "2026-27", given_name: "Ann", family_name: "Able", type: "senior", email: "ann@x.test", phone: "0400 000 001", address: "1 Lake St, Lakeside, 2000", paid: true },
    { ext_id: "2", season: "2026-27", given_name: "Jan", family_name: "van der Berg", type: "affiliate", email: null, phone: null, address: null, home_club: "Other Club", paid: false }]);
  assert.deepEqual(p.check.map(c => c.id), ["2", "5", "6"]);
});
test("sends once, then only changes, then ends those who left; never emergency contacts", async () => {
  const db = seed(), c = ctx(db);
  assert.equal((await R.sync(c, { today: TODAY })).sent, 2);
  assert.ok(!/SECRET|0499/.test(c.calls.map(x => x.o.body).join()), "no emergency contacts");
  assert.equal(c.calls[0].url, "https://feed.test/v1/memberships"); assert.equal(c.calls[0].o.headers["x-club-key"], "k");
  c.calls.length = 0; await R.sync(c, { today: TODAY }); assert.equal(rowsOf(c).length, 0);
  db.prepare("UPDATE members SET phone = '0400 000 002' WHERE id = '1'").run(); db.prepare("UPDATE members SET active = 'FALSE' WHERE id = '2'").run();
  const r = await R.sync(c, { today: TODAY }); assert.deepEqual([r.sent, r.ended], [1, 1]);
  assert.deepEqual(rowsOf(c)[1], { ext_id: "2", season: "2026-27", deleted: true });
  c.calls.length = 0; await R.sync(c, { today: TODAY }); assert.equal(rowsOf(c).length, 0);
  db.prepare("UPDATE members SET active = 'TRUE' WHERE id = '2'").run(); assert.equal((await R.sync(c, { today: TODAY })).sent, 1, "someone who comes back is sent again");
  assert.ok(!/Ann|Able|0400/.test(JSON.stringify(db.prepare("SELECT detail, old_value, new_value FROM audit_log").all())), "the log holds counts only");
});
test("a refused row is reported and tried again, and its member is still ended later", async () => {
  const db = seed(); let refuse = false;
  const c = ctx(db, (url, b) => refuse && b && !b.rows[0].deleted && { body: { results: b.rows.map(x => ({ ext_id: x.ext_id, status: "rejected", reason: "Check the email" })) } });
  await R.sync(c, { today: TODAY }); refuse = true;
  db.prepare("UPDATE members SET phone = '0400 000 009' WHERE id = '1'").run();
  assert.deepEqual((await R.sync(c, { today: TODAY })).refused, [{ id: "1", why: "Check the email" }]);
  assert.equal(R.plan(db, TODAY).send.length, 1);
  db.prepare("UPDATE members SET active = 'FALSE' WHERE id = '1'").run();
  assert.deepEqual(R.plan(db, TODAY).end.map(e => e.ext_id), ["1"]);
});
test("a new season does not end last season's members", async () => {
  const db = seed(), c = ctx(db); await R.sync(c, { today: TODAY });
  const p = R.plan(db, "2027-07-01"); assert.equal(p.send.length, 0); assert.equal(p.end.length, 0);
});
test("an emptied list ends nobody until a person allows it", async () => {
  const db = seed(10), c = ctx(db); await R.sync(c, { today: TODAY }); db.prepare("DELETE FROM members").run(); c.calls.length = 0;
  const r = await R.sync(c, { today: TODAY }); assert.deepEqual([r.held, r.ended, rowsOf(c).length], [12, 0, 0]);
  assert.equal(db.prepare("SELECT success FROM audit_log ORDER BY _id DESC").get().success, "Failed");
  assert.equal((await R.sync(c, { today: TODAY, allowMany: true })).ended, 12);
});
test("the State's answers are kept, and read from where we left off", async () => {
  const db = seed(), c = ctx(db, url => url.includes("/status") && { body: { as_of: "2026-12-24T00:00:00Z", memberships: [{ ext_id: "1", season: "2026-27", membership_status: "active", arya_no: "77" }, { ext_id: "2", season: "2026-27", membership_status: "returned", note: "Add an email" }] } });
  await R.sync(c, { today: TODAY });
  assert.deepEqual(db.prepare("SELECT member_id, status, arya_no, note FROM rya_members ORDER BY member_id").all(), [{ member_id: "1", status: "active", arya_no: "77", note: null }, { member_id: "2", status: "returned", arya_no: null, note: "Add an email" }]);
  await R.sync(c, { today: TODAY }); assert.ok(c.calls.at(-1).url.endsWith("since=2026-12-24T00%3A00%3A00Z"));
});
test("a warning from the Portal is listed and kept", async () => {
  const db = seed(), c = ctx(db, (u, b) => b && { body: { results: b.rows.map(x => ({ ext_id: x.ext_id, status: "created", membership_status: "pending", ...(x.home_club ? { warning: "home_club is not a club in this State" } : {}) })) } }
    || { body: { as_of: "2026-12-23T01:00:00Z", memberships: [{ ext_id: "2", season: "2026-27", membership_status: "pending" }] } });
  assert.ok((await R.sync(c, { today: TODAY })).check.some(x => x.id === "2" && /home_club/.test(x.why)));
  assert.match(db.prepare("SELECT note FROM rya_members WHERE member_id = '2'").get().note, /home_club/);
});
test("a server error is retried, and a refusal stops with the reason", async () => {
  const db = seed(), c = ctx(db, (u, b, n) => n < 3 && { status: 500, body: {} }); assert.equal((await R.sync(c, { today: TODAY })).sent, 2);
  const shut = ctx(seed(), () => ({ status: 403, body: { error: "MEMBERS_CLOSED", reason: "Member records are not open in your State yet" } }));
  await assert.rejects(R.sync(shut, { today: TODAY }), /MEMBERS_CLOSED/); assert.equal(shut.calls.length, 1);
  assert.equal(shut.db.prepare("SELECT count(*) n FROM rya_members").get().n, 0);
  await assert.rejects(R.sync({ db, config: {} }), /RYA_FEED_URL/);
});
