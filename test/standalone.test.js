const test = require("node:test");
const assert = require("node:assert");
const { openDb } = require("../src/db");
const { createApp } = require("../src/app");
const { signToken } = require("../src/auth");

test("standalone: serves Home, answers data calls, never forwards", async () => {
  const db = openDb(":memory:");
  db.prepare("INSERT INTO roles (role, label, rank, active) VALUES ('viewer','Viewer',1,1)").run();
  db.prepare("INSERT INTO role_perms (role, domain, codes) VALUES ('viewer','members','r')").run();
  db.prepare("INSERT INTO users (email, role, active) VALUES ('v@x.y','viewer',1)").run();
  const config = { allowedOrigins: [], tokenSecret: "s", internalKey: "k", standalone: true };
  let forwarded = 0;
  const server = createApp({ db, config, forward: async () => { forwarded++; } }).listen(0);
  await new Promise(r => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = body => fetch(base + "/gateway", { method: "POST", body: JSON.stringify(body) }).then(r => r.json());
  try {
    const token = signToken({ email: "v@x.y", role: "viewer", exp: Date.now() + 60000 }, "s");
    assert.deepEqual(await post({ action: "fetch", domain: "members", sheet: "Members", token }), { values: [] });
    assert.match((await post({ action: "fetch", domain: "calendar", sheet: "Event Data", token })).error, /Forbidden/);
    assert.match((await post({ action: "noSuchThing", token })).error, /Not built yet/);
    assert.equal((await post({ action: "listUsers", token })).error, "Forbidden");   // built, admin only
    assert.equal((await post({ action: "fbToken", token })).error, "Not built yet in smmcApp: fbToken");
    assert.equal((await post({ action: "fetch", domain: "members", sheet: "Members" })).code, "AUTH");
    assert.equal(forwarded, 0);
    const home = await fetch(base + "/Home/shared.js").then(r => r.text());
    assert.match(home, /const GATEWAY_URL = location\.origin \+ "\/gateway"/);
  } finally { server.close(); }
});
