const config = require("./config");
const { openDb } = require("./db");
const { createApp } = require("./app");
const { createMailer } = require("./mail");
const { startWeatherJobs } = require("./weather");
const { startElectionJobs } = require("./election-jobs");
const { startFacebookJobs } = require("./facebook");
const { startEmailJobs } = require("./email");
const { startAvgJobs } = require("./avgscore");

const db = openDb(config.dbPath);
db.prepare("INSERT OR IGNORE INTO routes (action, enabled, phase) VALUES ('ping', 1, 0)").run();
for (const a of ["passwordLogin", "requestCode", "verifyCode", "login", "changePassword", "trackPageView"]) {
  db.prepare("INSERT OR IGNORE INTO routes (action, enabled, phase) VALUES (?, 0, 0)").run(a);   // off until you switch it on
}

const mail = createMailer();
const server = createApp({ db, config, mail }).listen(config.port, "127.0.0.1", () =>
  console.log(`smmcApp listening on http://127.0.0.1:${config.port} (gateway at /gateway)`)
);

const stopWeather = startWeatherJobs({ db, config });
const stopElections = startElectionJobs({ db, config, mail });
const stopFacebook = startFacebookJobs({ db, config, mail });
const stopEmail = startEmailJobs({ db, config, mail });
const stopAvg = startAvgJobs({ db, config, mail });
const stopReplies = require("./replies").startReplyJobs({ db, config });
const stopLate = require("./late-results").startLateJobs({ db, config, mail });
const stopWebQ = require("./webquery").startWebQueryJobs({ db, config, mail });
const stopRya = require("./rya-members").startRyaJobs({ db, config });
const stopApps = require("./applications").startApplicationJobs({ db, config, mail });

// pm2 / NSSM stop: finish requests and close SQLite cleanly so the WAL is checkpointed.
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => server.close(() => { stopWeather(); stopElections(); stopFacebook(); stopEmail(); stopAvg(); stopApps(); stopReplies(); stopLate(); stopWebQ(); stopRya(); db.close(); process.exit(0); }));
}
