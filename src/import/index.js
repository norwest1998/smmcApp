// npm run import -- <phase...|all> [--dry-run] [--skip-bad] [--force]
const { dbPath } = require("../config");
const { openDb } = require("../db");
const { PHASES, createLocator, importPhase } = require("./load");
const { fetchGrid } = require("./sheets");

async function main(args) {
  const flags = new Set(args.filter(a => a.startsWith("--")));
  const unknown = [...flags].filter(f => !["--dry-run", "--skip-bad", "--force"].includes(f));
  let phases = args.filter(a => !a.startsWith("--"));
  if (phases.includes("all")) phases = PHASES.map((_, i) => String(i));
  if (unknown.length || !phases.length || !phases.every(p => /^\d+$/.test(p) && PHASES[p])) {
    throw new Error(`Usage: npm run import -- <phase 0-${PHASES.length - 1}|all> [--dry-run] [--skip-bad] [--force]`);
  }

  const db = openDb(dbPath);
  const options = {
    fetchGrid, locate: await createLocator(fetchGrid, process.env),
    dryRun: flags.has("--dry-run"), skipBad: flags.has("--skip-bad"), force: flags.has("--force"),
  };
  for (const phase of phases.map(Number)) {
    const report = await importPhase(db, phase, options);
    console.log(`\nPhase ${phase}: ${report.saved ? "saved" : "NOT saved"}`);
    console.table(report.counts);
    report.notes.forEach(n => console.log("note:", n));
    report.bad.forEach(b => console.log("BAD: ", b));
    if (report.bad.length) process.exitCode = 1;
  }
  db.close();
}

main(process.argv.slice(2)).catch(e => { console.error(e.message); process.exit(1); });
