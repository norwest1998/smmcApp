// npm run send-members              shows what would go to the RYA Portal, and sends nothing
// npm run send-members -- --send    sends it. Add --allow-many to end more than a quarter of the members at once
const config = require("./config");
const { openDb } = require("./db");
const { plan, sync } = require("./rya-members");

const db = openDb(config.dbPath), has = f => process.argv.includes(f);
const list = (title, rows) => { if (rows.length) console.log(`\n${title}\n` + rows.map(r => "  " + r).join("\n")); };
(async () => {
  const p = plan(db);
  console.log(`Season ${p.season.label}: ${p.current} current members, ${p.send.length} new or changed, ${p.end.length} to end.`);
  if (!has("--send")) {
    list("To send", p.send.map(r => `${r.ext_id}  ${r.given_name} | ${r.family_name}  (${r.type}${r.paid ? ", paid" : ""})`));
    list("To end", p.end.map(r => r.ext_id));
    list("Check these", p.check.map(c => `${c.id || "?"}  ${c.name}: ${c.why}`));
    if (p.tooMany) console.log("\nThat is a lot to end at once. Nothing is ended without --allow-many.");
    return console.log("\nNothing was sent. Add -- --send to send.");
  }
  const r = await sync({ db, config, fetch }, { allowMany: has("--allow-many") });
  console.log(`${r.sent} sent, ${r.ended} ended, ${r.refused.length} refused.`);
  list("Check these", r.check.map(c => `${c.id || "?"}  ${c.name}: ${c.why}`));
  if (r.held) console.log(`${r.held} not ended, because that is a lot at once. Check them, then add --allow-many.`);
  list("Refused", r.refused.map(x => `${x.id}: ${x.why}`));
})().catch(e => { console.error(e.message); process.exitCode = 1; }).finally(() => db.close());
