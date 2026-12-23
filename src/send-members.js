// npm run send-members              shows what would go to the RYA Portal, members then boats, and sends nothing
// npm run send-members -- --send    sends it. Add --allow-many to end more than a quarter of the list at once
const config = require("./config");
const { openDb } = require("./db");
const members = require("./rya-members"), boats = require("./rya-boats");

const db = openDb(config.dbPath), has = f => process.argv.includes(f);
const list = (title, rows) => { if (rows.length) console.log(`\n${title}\n` + rows.map(r => "  " + r).join("\n")); };
const checks = rows => list("Check these", rows.map(c => `${c.id || "?"}  ${c.name}: ${c.why}`));
const PARTS = [["members", members, r => `${r.ext_id}  ${r.given_name} | ${r.family_name}  (${r.type}${r.paid ? ", paid" : ""})`],
  ["boats", boats, r => `${r.ext_id}  ${r.class} ${r.sail_no ?? "no sail number"}, hull ${r.hrn ?? "not known"}, owner ${r.owner_ext_id}`]];
(async () => {
  for (const [name, part, show] of PARTS) {
    const p = part.plan(db);
    console.log(`\n${p.season ? `Season ${p.season.label}: ` : ""}${p.current} current ${name}, ${p.send.length} new or changed, ${p.end.length} to end.`);
    if (!has("--send")) {
      list("To send", p.send.map(show)); list("To end", p.end.map(r => r.ext_id)); checks(p.check);
      if (p.tooMany) console.log("\nThat is a lot to end at once. Nothing is ended without --allow-many.");
      continue;
    }
    const r = await part.sync({ db, config, fetch }, { allowMany: has("--allow-many") });
    console.log(`${r.sent} sent, ${r.ended} ended, ${r.refused.length} refused.`);
    checks(r.check);
    if (r.held) console.log(`${r.held} not ended, because that is a lot at once. Check them, then add --allow-many.`);
    list("Refused", r.refused.map(x => `${x.id}: ${x.why}`));
  }
  if (!has("--send")) console.log("\nNothing was sent. Add -- --send to send.");
})().catch(e => { console.error(e.message); process.exitCode = 1; }).finally(() => db.close());
