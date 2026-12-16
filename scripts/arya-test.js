// ARYA API tester. Sends a clearly labelled TEST event to mySailingResults as a DRAFT (not on the public calendar),
// and can hide it again. Every call is written to the audit log like a real one.
//   npm run arya:test                      show the payload and settings; sends nothing
//   npm run arya:test -- --send            create the test draft event
//   npm run arya:test -- --cancel last     mark the newest test event cancelled_hidden (or --cancel TEST-<id>)
//   npm run arya:test -- --event <HexKey>  use a real event from your calendar instead (still sent as draft)
//   npm run arya:test -- --send --class IOM --type "Club Racing (HCP)"   try another class / race type
const config = require("../src/config");
const { openDb } = require("../src/db");
const arya = require("../src/arya");

const args = process.argv.slice(2), has = f => args.includes(f), val = f => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined);
const db = openDb(config.dbPath);
const ctx = { db, config, fetch, user: { email: "arya-test (cli)", name: "ARYA tester" } };
const out = o => console.log(JSON.stringify(o, null, 2));

(async () => {
  if (val("--cancel")) {
    const key = val("--cancel") === "last"
      ? (db.prepare("SELECT event_key FROM arya_events WHERE event_key LIKE 'TEST-%' ORDER BY rowid DESC LIMIT 1").get() || {}).event_key
      : val("--cancel");
    if (!key) return console.log("No test event found to cancel.");
    return out(await arya.setStatus(ctx, { hex_key: key }, "cancelled_hidden"));
  }

  let ev;
  if (val("--event")) {
    ev = db.prepare("SELECT * FROM events WHERE trim(hex_key) = ?").get(val("--event"));
    if (!ev) return console.log("No event with HexKey " + val("--event"));
  } else {
    const d = new Date(Date.now() + 60 * 864e5);
    ev = { hex_key: "TEST-" + Date.now().toString(36).toUpperCase(), date: d.toISOString().slice(0, 10), class: val("--class") || "SOL",
      event_type: val("--type") || "Competition", regatta_type: "Scratch", event_name: "smmcApp API test (ignore)", series_id: "" };
  }
  const payload = arya.buildPayload(ev, config, db, "draft");
  console.log(`Key set: ${config.msrApiKey ? "yes" : "NO (set MSR_API_KEY in .env)"}   Club: ${config.msrClubId}   Base: ${config.msrBaseUrl}`);
  console.log("Payload:"); out(payload);
  if (!has("--send")) return console.log("\nDry run only. Add --send to create this draft event on mySailingResults.");
  if (!config.msrApiKey) return console.log("\nNot sent: MSR_API_KEY is not set.");
  const r = await arya.pushEvent(ctx, ev, { status: "draft" });
  console.log("\nResult:"); out(r);
  if (r.success) console.log(`\nCheck it in mySailingResults Admin, then hide it with:  npm run arya:test -- --cancel ${ev.hex_key}`);
  else console.log("\nSee the HTTP status in the error: 401 key, 403 permission or club, 409 reference clash, 422 a field (class_id, event_type_id, dates).");
})().catch(e => console.log("Failed:", e.message)).finally(() => db.close());
