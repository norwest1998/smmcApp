const test = require("node:test");
const assert = require("node:assert");
const { openDb } = require("../src/db");
const { createApp } = require("../src/app");
const { signToken } = require("../src/auth");

const config = {
  allowedOrigins: ["https://home.example"], appsScriptUrl: "https://script.example/exec",
  tokenSecret: "s", internalKey: "k",
};

async function start(handlers, forwarded) {
  const db = openDb(":memory:");
  db.prepare("INSERT INTO routes (action) VALUES ('ping'), ('secret')").run();
  db.prepare("INSERT INTO users (email, role, active) VALUES ('a@b.c', 'viewer', 1)").run();
  const forward = async (url, opts = {}) => {
    forwarded.push({ url, opts });
    return { status: 200, text: async () => JSON.stringify({ success: true, from: "apps-script" }) };
  };
  const server = createApp({ db, config, handlers, forward }).listen(0);
  await new Promise(r => server.once("listening", r));
  return { db, server, base: `http://127.0.0.1:${server.address().port}/gateway` };
}

const post = (base, body) => fetch(base, {
  method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8", Origin: "https://home.example" },
  body: JSON.stringify(body),
});

test("owned actions are answered by Express, others forwarded unchanged", async () => {
  const forwarded = [];
  const handlers = {
    ping: Object.assign(() => ({ success: true, from: "express" }), { public: true }),
    secret: () => ({ success: true, from: "express" }),
  };
  const { db, server, base } = await start(handlers, forwarded);
  try {
    let r = await post(base, { action: "ping" });
    assert.equal(r.headers.get("access-control-allow-origin"), "https://home.example");
    assert.equal((await r.json()).from, "express");

    r = await post(base, { action: "getMembers", token: "t" });
    assert.equal((await r.json()).from, "apps-script");
    assert.equal(JSON.parse(forwarded[0].opts.body).action, "getMembers");

    r = await fetch(base + "?action=listFolder&folder=x");
    assert.equal((await r.json()).from, "apps-script");
    assert.match(forwarded[1].url, /action=listFolder&folder=x/);

    // Protected handler needs a token; rolling back a route sends it to Apps Script again.
    assert.equal((await (await post(base, { action: "secret" })).json()).code, "AUTH");
    const tok = signToken({ email: "a@b.c", exp: Date.now() + 60000 }, "s");
    assert.equal((await (await post(base, { action: "secret", token: tok })).json()).from, "express");
    db.prepare("UPDATE routes SET enabled = 0 WHERE action = 'secret'").run();
    assert.equal((await (await post(base, { action: "secret", token: tok })).json()).from, "apps-script");

    const logged = db.prepare("SELECT handled_by, COUNT(*) n FROM gateway_log GROUP BY handled_by").all();
    assert.deepEqual(Object.fromEntries(logged.map(r => [r.handled_by, r.n])), { express: 3, "apps-script": 3 });
  } finally { server.close(); }
});
