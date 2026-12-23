const test = require("node:test");
const assert = require("node:assert");
const { openDb } = require("../src/db");
const M = require("../src/rya-members"), B = require("../src/rya-boats");

const TODAY = "2026-12-23";
function seed(more = 0) {
  const db = openDb(":memory:"), m = db.prepare("INSERT INTO members (id, active, member_name, membership, end_date) VALUES (?,?,?,'Full','2027-06-30')"), b = db.prepare("INSERT INTO class_members (boat_id, active, member, class, sail_no, model, hrn, hull_colour, class_id) VALUES (?,?,?,?,?,?,?,?,?)");
  m.run("1", "TRUE", "Ann Able"); m.run("2", "FALSE", "Gone Away"); m.run("3", "TRUE", "Sam Same"); m.run("4", "TRUE", "Sam Same"); m.run("5", "TRUE", "Mononym");
  db.prepare("INSERT INTO classes (class_id, class_name) VALUES ('c9', 'Soling')").run();
  b.run("10", "TRUE", " ann  able ", "IOM", "07", "Britpop", "AUS-1234", "Red", ""); b.run("11", "TRUE", "Ann Able", "", "12", "", "n/a", "", "c9");
  b.run("12", "FALSE", "Ann Able", "IOM", "1", "", "", "", ""); b.run("13", "TRUE", "Gone Away", "IOM", "2", "", "", "", ""); b.run("14", "TRUE", "Sam Same", "IOM", "3", "", "", "", ""); b.run("15", "TRUE", "Ann Able", "Tugboat", "4", "", "", "", ""); b.run("16", "TRUE", "Mononym", "IOM", "5", "", "", "", "");
  for (let i = 0; i < more; i++) b.run("x" + i, "TRUE", "Ann Able", "DF95", String(i), "", "", "", "");
  return db;
}
function ctx(db, reply) {
  const calls = [];
  return { db, calls, wait: 0, config: { ryaFeedUrl: "https://feed.test/v1", ryaFeedKey: "k" }, fetch: async (url, o) => {
    const body = o.body && JSON.parse(o.body); calls.push({ url, body });
    const r = (reply && reply(url, body)) || { body: body ? { results: body.rows.map(x => ({ ext_id: x.ext_id, status: "created", ...(x.deleted ? {} : { registration: x.hrn ? "registered" : "no_hull_number", owner_status: "ours", sail_no: x.sail_no }) })) } : { as_of: "2026-12-23T01:00:00Z", boats: [] } };
    return { status: r.status || 200, json: async () => r.body };
  } };
}
const rowsOf = c => c.calls.filter(x => x.body).flatMap(x => x.body.rows);

test("only the active boats of current members are planned, and unclear ones are listed", () => {
  const p = B.plan(seed(), TODAY);
  assert.deepEqual(p.send, [{ ext_id: "10", class: "IOM", owner_ext_id: "1", hrn: "AUS1234", sail_no: "07", model: "Britpop", colour: "Red", active: true },
    { ext_id: "11", class: "SOL", owner_ext_id: "1", hrn: null, sail_no: "12", model: null, colour: null, active: true }]);
  assert.deepEqual(p.check.map(c => c.id), ["14", "15", "16"]);
});
test("sends once, then only changes, and takes a member's boats off the list when they leave", async () => {
  const db = seed(), c = ctx(db); assert.equal((await B.sync(c, { today: TODAY })).sent, 2);
  assert.equal(c.calls[0].url, "https://feed.test/v1/boats");
  assert.deepEqual(db.prepare("SELECT boat_id, status, sail_no FROM rya_boats ORDER BY boat_id").all(), [{ boat_id: "10", status: "registered", sail_no: "07" }, { boat_id: "11", status: "no_hull_number", sail_no: "12" }]);
  c.calls.length = 0; await B.sync(c, { today: TODAY }); assert.equal(rowsOf(c).length, 0);
  db.prepare("UPDATE class_members SET hrn = '77' WHERE boat_id = '11'").run(); await B.sync(c, { today: TODAY }); assert.deepEqual(rowsOf(c).map(r => [r.ext_id, r.hrn]), [["11", "77"]]);
  db.prepare("UPDATE members SET active = 'FALSE' WHERE id = '1'").run(); assert.equal((await B.sync(c, { today: TODAY })).ended, 2);
  c.calls.length = 0; await B.sync(c, { today: TODAY }); assert.equal(rowsOf(c).length, 0);
});
test("a boat whose owner the Portal does not know yet is sent again next time", async () => {
  const db = seed(), c = ctx(db, (u, b) => b && { body: { results: b.rows.map(x => ({ ext_id: x.ext_id, status: "created", registration: "no_owner", warning: "owner_ext_id is not a member you have sent" })) } });
  assert.ok((await B.sync(c, { today: TODAY })).check.some(x => /owner_ext_id/.test(x.why))); assert.equal(B.plan(db, TODAY).send.length, 2);
});
test("registrations come back, and an emptied list ends nothing until a person allows it", async () => {
  const db = seed(10), c = ctx(db, (u, b) => !b && { body: { as_of: "2026-12-24T00:00:00Z", boats: [{ ext_id: "10", registration: "sent_back", owner_status: "ours", sail_no: "08", note: "Send the certificate" }] } });
  await B.sync(c, { today: TODAY }); assert.deepEqual(db.prepare("SELECT status, sail_no, note FROM rya_boats WHERE boat_id = '10'").get(), { status: "sent_back", sail_no: "08", note: "Send the certificate" });
  db.prepare("DELETE FROM class_members").run(); assert.deepEqual([(await B.sync(c, { today: TODAY })).held, B.plan(db, TODAY).tooMany], [12, true]);
  assert.equal((await B.sync(c, { today: TODAY, allowMany: true })).ended, 12);
});
test("a key without Boats stops boats, and members are unaffected", async () => {
  const db = seed(), c = ctx(db, u => u.endsWith("/boats") ? { status: 403, body: { error: "KEY_SCOPE", reason: "This key is not allowed to use this area" } } : u.endsWith("/memberships") ? null : { body: { as_of: "2026-12-23T01:00:00Z" } });
  await M.sync(c, { today: TODAY }); await assert.rejects(B.sync(c, { today: TODAY }), /KEY_SCOPE/);
  assert.equal(db.prepare("SELECT count(*) n FROM rya_members").get().n, 3); assert.equal(db.prepare("SELECT success FROM audit_log ORDER BY _id DESC").get().success, "Failed");
});
