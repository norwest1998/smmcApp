const test = require("node:test");
const assert = require("node:assert");
const { openDb } = require("../src/db");
const { createApp } = require("../src/app");
const { liveEvents } = require("../src/live-api");

function seed(now) {
  const db = openDb(":memory:");
  const ev = db.prepare("INSERT INTO events (hex_key, date, start, class, regatta_type, results, event_name) VALUES (?,?,?,?,?,?,?)");
  ev.run("L1", "2026-12-16", "10:00", "DF95", "Scratch", "In Progress", "DF95 Scratch");
  ev.run("L2", "2026-12-16", "11:00", "IOM", "Scratch", "Processed", "IOM Scratch");
  ev.run("L3", "2026-12-10", "10:00", "DF65", "Scratch", "In Progress", "DF65 stale");
  const view = JSON.stringify({ title: "DF95 Scratch Rd 1", date: "2026-12-16", status: "live", races: 2, handicaps: false,
    rows: [{ pos: 1, sail: "7", member: "Ann", net: 2, scores: [1, 1] }, { pos: 2, sail: "9", member: "Bob", net: 4, scores: [2, 2] }] });
  const d = db.prepare("INSERT INTO capture_drafts (hex_key, rev, state, view, updated, status) VALUES (?,?,?,?,?,?)");
  d.run("L1", 3, "", view, now - 60000, "live");
  d.run("L3", 1, "", "{}", now - 48 * 3600000, "live");   // In Progress but untouched for two days
  return db;
}

test("live: only fresh In Progress events, with the capturer's snapshot", () => {
  const now = Date.now(), db = seed(now), l = liveEvents(db, "", now);
  assert.deepEqual(l.map(x => x.id), ["L1"]);
  assert.equal(l[0].title, "DF95 Scratch Rd 1"); assert.equal(l[0].races, 2); assert.equal(l[0].rows[1].member, "Bob");
  assert.deepEqual(liveEvents(db, "L2", now), []);
});

test("/live is public and returns the live events", async () => {
  const db = seed(Date.now()), app = createApp({ db, config: { allowedOrigins: [], tokenSecret: "s", internalKey: "k", standalone: true } }), server = app.listen(0);
  await new Promise(r => server.once("listening", r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`, r = await fetch(base + "/live").then(x => x.json());
    assert.equal(r.live, true); assert.equal(r.events.length, 1); assert.equal(r.events[0].id, "L1");
    assert.equal((await fetch(base + "/live?event=L2").then(x => x.json())).live, false);
  } finally { server.close(); }
});
