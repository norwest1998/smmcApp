const test = require("node:test");
const assert = require("node:assert");
const { openDb } = require("../src/db");
const { createApp } = require("../src/app");
const { verifyToken } = require("../src/auth");
const { pwdHash } = require("../src/handlers/login");

const config = { allowedOrigins: [], appsScriptUrl: "", tokenSecret: "secret", internalKey: "" };

async function start() {
  const db = openDb(":memory:");
  const mails = [];
  const salt = "salt-1";
  db.prepare("INSERT INTO settings (key, value) VALUES ('tokenTtlMin', '150')").run();
  db.prepare("INSERT INTO roles (role, label, rank, active) VALUES ('viewer', 'Viewer', 1, 1)").run();
  db.prepare(`INSERT INTO users (email, role, name, active, login_type, salt, pwd_hash, must_change)
              VALUES ('Sam@Club.org', 'Viewer', 'Sam', 1, 'password,code', ?, ?, 0)`)
    .run(salt, pwdHash("correct horse battery", salt, config.tokenSecret));
  for (const a of ["passwordLogin", "requestCode", "verifyCode", "changePassword", "trackPageView"]) {
    db.prepare("INSERT INTO routes (action) VALUES (?)").run(a);
  }
  const server = createApp({ db, config, mail: async (to, subject, text) => mails.push({ to, subject, text }) }).listen(0);
  await new Promise(r => server.once("listening", r));
  const call = async body => (await fetch(`http://127.0.0.1:${server.address().port}/gateway`, {
    method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify(body),
  })).json();
  return { db, server, call, mails };
}

test("password login, lockout and change", async () => {
  const { db, server, call } = await start();
  try {
    let r = await call({ action: "passwordLogin", userId: " SAM@club.org ", password: "correct horse battery", userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/120.0" });
    assert.equal(r.success, true);
    assert.equal(r.role, "viewer");
    assert.equal(verifyToken(r.token, "secret").email, "sam@club.org");
    assert.equal(db.prepare("SELECT user_agent, status FROM login_log").get().user_agent, "Chrome 120 · Windows");

    // the token works for a protected action, and a wrong old password is refused
    r = await call({ action: "changePassword", token: r.token, oldPassword: "nope", newPassword: "a brand new password" });
    assert.match(r.error, /incorrect/);
    const tok = (await call({ action: "passwordLogin", userId: "sam@club.org", password: "correct horse battery" })).token;
    r = await call({ action: "changePassword", token: tok, oldPassword: "correct horse battery", newPassword: "a brand new password" });
    assert.equal(r.success, true);
    assert.equal((await call({ action: "passwordLogin", userId: "sam@club.org", password: "a brand new password" })).success, true);

    // five bad passwords lock the account, even for the right password
    for (let i = 0; i < 5; i++) assert.equal((await call({ action: "passwordLogin", userId: "sam@club.org", password: "bad" })).code, "AUTH");
    assert.match((await call({ action: "passwordLogin", userId: "sam@club.org", password: "a brand new password" })).error, /Too many/);
  } finally { server.close(); }
});

test("email code login", async () => {
  const { db, server, call, mails } = await start();
  try {
    assert.equal((await call({ action: "requestCode", email: "nobody@club.org" })).success, true);
    assert.equal(mails.length, 0);
    await call({ action: "requestCode", email: "sam@club.org" });
    await call({ action: "requestCode", email: "sam@club.org" });          // within a minute: no second email
    assert.equal(mails.length, 1);
    const code = mails[0].text.match(/\d{6}/)[0];
    assert.equal((await call({ action: "verifyCode", email: "sam@club.org", code: "000000" })).code, "AUTH");
    const ok = await call({ action: "verifyCode", email: "sam@club.org", code });
    assert.equal(ok.success, true);
    assert.equal((await call({ action: "verifyCode", email: "sam@club.org", code })).code, "AUTH");   // single use
    assert.ok(db.prepare("SELECT last_login_at FROM users").get().last_login_at);
  } finally { server.close(); }
});

test("page views are recorded once, and a deactivated user's token stops working", async () => {
  const { db, server, call } = await start();
  try {
    const { token } = await call({ action: "passwordLogin", userId: "sam@club.org", password: "correct horse battery" });
    assert.equal((await call({ action: "trackPageView", token, page: "results.html" })).tracked, true);
    assert.equal((await call({ action: "trackPageView", token, page: "results.html" })).tracked, false);
    assert.equal(db.prepare("SELECT count(*) n FROM page_views").get().n, 1);
    db.prepare("UPDATE users SET active = 0").run();
    assert.equal((await call({ action: "trackPageView", token, page: "other.html" })).code, "AUTH");
  } finally { server.close(); }
});
