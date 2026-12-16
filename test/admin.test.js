const test = require("node:test");
const assert = require("node:assert");
const { openDb } = require("../src/db");
const a = require("../src/handlers/admin");
const { pwdHash } = require("../src/handlers/login");

function setup() {
  const db = openDb(":memory:");
  db.prepare("INSERT INTO roles (role, label, rank, active) VALUES ('viewer','Viewer',1,1),('editor','Editor',2,1),('admin','Admin',3,1)").run();
  db.prepare("INSERT INTO role_perms (role, domain, codes) VALUES ('viewer','members','r')").run();
  db.prepare("INSERT INTO users (email, role, name, active, login_type, must_change) VALUES ('boss@x.y','admin','Boss',1,'google,code',0),('v@x.y','viewer','Vee',1,'code',0)").run();
  const sent = [], config = { tokenSecret: "s", port: 3000 };
  return { db, sent, config, admin: { email: "boss@x.y", role: "admin", name: "Boss" }, mail: async (to, subject, text) => sent.push({ to, subject, text }) };
}

test("users: list, add, update, and own-role protection", () => {
  const { db, admin, config } = setup(), ctx = { db, config, user: admin };
  const l = a.listUsers({}, ctx).values;
  assert.equal(l.length, 2); assert.equal(l[0].Active, true); assert.equal(l[0].HasPassword, false);
  assert.deepEqual(Object.keys(l[0]).includes("PwdHash"), false);
  assert.equal(a.addUser({ email: "new@gmail.com", name: "N" }, ctx).loginType, "google,code");
  assert.equal(a.createUser({ email: "x@club.org", role: "editor" }, ctx).loginType, "code");
  assert.match(a.addUser({ email: "new@gmail.com" }, ctx).error, /already exists/);
  assert.match(a.updateUser({ email: "boss@x.y", role: "viewer" }, ctx).error, /own role/);
  assert.equal(a.updateUser({ email: "v@x.y", role: "editor", newEmail: "vee@x.y", clearLock: true }, ctx).updated, 3 - 1);
  assert.equal(db.prepare("SELECT role FROM users WHERE email = 'vee@x.y'").get().role, "editor");
  assert.ok(db.prepare("SELECT count(*) n FROM audit_log WHERE sheet = 'Users'").get().n >= 3);
});

test("access config: preview, save, history, version", () => {
  const { db, admin, config } = setup(), ctx = { db, config, user: admin };
  const cur = a.getAccessConfig({}, ctx);
  assert.equal(cur.source, "sheets");
  const draft = JSON.parse(JSON.stringify(cur.config)); draft.perms.viewer.notes = "r";
  assert.deepEqual(a.previewAccessConfig({ config: draft }, ctx).diff, ["perm viewer / notes: (none) -> r"]);
  assert.equal(a.saveAccessConfig({ config: JSON.stringify(draft) }, ctx).changes, 1);
  assert.equal(db.prepare("SELECT codes FROM role_perms WHERE role='viewer' AND domain='notes'").get().codes, "r");
  assert.equal(a.listAccessHistory({}, ctx).values.length, 2);   // initial snapshot + this save
  assert.equal(a.getAccessVersion({ version: 1 }, ctx).config.perms.viewer.notes, undefined);
  draft.roles = draft.roles.filter(r => r.role !== "viewer");
  assert.match(a.saveAccessConfig({ config: draft }, ctx).error, /still have users/);
  assert.equal(a.getRoles({}, ctx).roles.length, 3);
});

test("password setup link: request, validate, complete, then sign in", async () => {
  const { db, admin, config, sent, mail } = setup(), ctx = { db, config, mail, user: admin };
  await a.requestRegister({ email: "nobody@x.y" }, ctx);
  assert.equal(sent.length, 0);                                   // unknown email: same reply, nothing sent
  await a.requestRegister({ email: "v@x.y", next: "index.html" }, ctx);
  const setup_ = sent[0].text.match(/setup=([0-9a-f]+)/)[1];
  assert.equal(a.validateSetup({ setup: setup_ }, ctx).email, "v@x.y");
  assert.match((await a.completeRegister({ setup: setup_, newPassword: "short" }, ctx)).error, /10 characters/);
  const s = await a.completeRegister({ setup: setup_, newPassword: "a long password!" }, ctx);
  assert.equal(s.success, true); assert.equal(s.next, "index.html");
  assert.match(a.validateSetup({ setup: setup_ }, ctx).error, /expired/);   // one use only
  const row = db.prepare("SELECT * FROM users WHERE email = 'v@x.y'").get();
  assert.equal(row.pwd_hash, pwdHash("a long password!", row.salt, "s"));
  assert.match(row.login_type, /password/);
});

test("my details: read and edit own record and boats only", () => {
  const { db, config } = setup(), user = { email: "ann@x.y", role: "viewer" }, ctx = { db, config, user };
  db.prepare("INSERT INTO members (id, member_name, email, phone, whatsapp) VALUES ('1','Ann Lee','ann@x.y','111','FALSE')").run();
  db.prepare("INSERT INTO class_members (boat_id, member, class, active, gh) VALUES ('b1','Ann Lee','Soling','TRUE','FALSE'),('b2','Bob','Soling','TRUE','FALSE')").run();
  db.prepare("INSERT INTO classes (class_id, class_name) VALUES ('1','Soling')").run();
  const p = a.getMyProfile({}, ctx);
  assert.equal(p.member.MemberName, "Ann Lee"); assert.equal(p.boats.length, 1); assert.deepEqual(p.classes, ["Soling"]);
  const r = a.updateMyProfile({ fields: { Phone: "222", WhatsApp: true, Email: "evil@x.y" }, boats: [{ BoatID: "b1", Model: "X" }, { BoatID: "b2", Model: "Hack" }] }, ctx);
  assert.equal(r.updated, 3);
  assert.equal(db.prepare("SELECT model FROM class_members WHERE boat_id='b2'").get().model, null);
  assert.equal(db.prepare("SELECT whatsapp FROM members").get().whatsapp, "TRUE");
  assert.equal(a.addMyBoat({ boat: { Class: "Soling", SailNo: "5" } }, ctx).boats.length, 2);
  assert.match(a.getMyProfile({}, { ...ctx, user: { email: "no@x.y" } }).error, /No member record/);
});
