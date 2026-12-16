const test = require("node:test");
const assert = require("node:assert");
const { openDb } = require("../src/db");
const h = require("../src/handlers/data");
const { registry } = require("../src/sheets");

function setup() {
  const db = openDb(":memory:");
  db.prepare("INSERT INTO roles (role, label, rank, active) VALUES ('viewer','Viewer',1,1),('editor','Editor',3,1),('admin','Admin',4,1)").run();
  db.prepare("INSERT INTO role_perms (role, domain, codes) VALUES ('viewer','members','r'),('editor','members','rw'),('editor','audit','r')").run();
  const user = role => ({ email: role + "@x.y", name: role, role });
  return { db, viewer: user("viewer"), editor: user("editor"), admin: user("admin") };
}
const headers = (db, d, s) => registry(db).find(e => e[d])[d].sheets[s].headers;

test("append, fetch, update, delete a Members row with the same JSON shape", () => {
  const { db, editor, viewer } = setup();
  const hs = headers(db, "members", "Members"), key = hs[0];
  assert.deepEqual(h.fetch({ domain: "members", sheet: "Members" }, { db, user: viewer }), { values: [] });
  assert.equal(h.append({ domain: "members", sheet: "Members", rowData: { [key]: "M1", "Member Name": "Ann", Nope: "x" } }, { db, user: editor }).warnings.length, 1);
  const { values } = h.fetch({ domain: "members", sheet: "Members" }, { db, user: viewer });
  assert.equal(values.length, 1);
  assert.equal(values[0][key], "M1");
  assert.equal(values[0][hs[1]], "");          // empty cells come back as ""
  const up = h.update({ domain: "members", sheet: "Members", hexKey: "M1", updates: { [hs[1]]: "Yes" } }, { db, user: editor });
  assert.deepEqual(up, { success: true, updatedCount: 1 });
  assert.equal(h.search({ domain: "members", sheet: "Members", filters: [{ key: key.toUpperCase(), value: "M1" }] }, { db, user: viewer }).values.length, 1);
  assert.equal(db.prepare("SELECT count(*) n FROM audit_log WHERE hex_code = 'M1'").get().n, 2);   // append + update
  assert.match(h.delete({ domain: "members", sheet: "Members", hexKey: "M1" }, { db, user: editor }).error, /Forbidden/);
  assert.equal(h.delete({ domain: "members", sheet: "Members", hexKey: "M1" }, { db, user: { email: "a@x.y", role: "admin" } }).success, true);
  assert.equal(h.fetch({ domain: "members", sheet: "Members" }, { db, user: viewer }).values.length, 0);
});

test("roles are enforced, and batchWrite saves all or nothing", () => {
  const { db, editor, viewer } = setup();
  const key = headers(db, "members", "Members")[0];
  assert.match(h.append({ domain: "members", sheet: "Members", rowData: { [key]: "M2" } }, { db, user: viewer }).error, /Forbidden/);
  assert.match(h.fetch({ domain: "users", sheet: "Users" }, { db, user: setup().admin }).error, /Forbidden/);
  const r = h.batchWrite({ ops: [
    { op: "append", domain: "members", sheet: "Members", rowData: { [key]: "M3" } },
    { op: "update", domain: "members", sheet: "Members", hexKey: "NOPE", updates: { x: 1 } },
  ] }, { db, user: editor });
  assert.equal(r.success, false);
  assert.equal(db.prepare("SELECT count(*) n FROM members").get().n, 0);
  assert.equal(h.batchWrite({ ops: [{ op: "append", domain: "members", sheet: "Members", rowData: { [key]: "M4" } }] }, { db, user: editor }).completed, 1);
});

test("users.active comes back as TRUE/FALSE and the registry lists every sheet", () => {
  const { db, admin } = setup();
  db.prepare("INSERT INTO roles (role, label, rank, active) VALUES ('coord','Coord',2,0)").run();
  const v = h.fetch({ domain: "audit", sheet: "Roles" }, { db, user: admin }).values;
  assert.equal(v.find(r => r.Role === "coord").Active, "FALSE");
  assert.ok(h.getRegistry({}, { db }).data.length >= 10);
});
