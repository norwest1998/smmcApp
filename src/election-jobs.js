// Hourly election tick: closes nominations and voting on time, sends vote invites and the reminder, finalises.
// Safe to re-run. Turn on with ELECTION_JOBS=1 (needs BALLOT_SALT, SMTP_*, PORTAL_URL, SECRETARY_EMAIL in .env).
const { tick } = require("./handlers/elections");

function startElectionJobs({ db, config, mail, intervalMs = 3600000 }) {
  if (!config.electionJobs) return () => {};
  const run = () => tick({ db, config, mail, user: { email: "system (elections)", role: "admin" } })
    .catch(e => console.warn("election tick:", e.message));
  const id = setInterval(run, intervalMs);
  id.unref();
  run();
  return () => clearInterval(id);
}

module.exports = { startElectionJobs };
