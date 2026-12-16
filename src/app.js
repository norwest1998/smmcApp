const path = require("path");
const express = require("express");
const { createGateway } = require("./gateway");
const { createResultsWeb } = require("./results-web");
const { createHomeApi } = require("./home-api");
const { createLiveApi } = require("./live-api");
const { createMemberUpdate } = require("./member-update");
const { createApplicationsWeb } = require("./applications-web");

function createApp({ db, config, handlers = require("./handlers"), forward, mail }) {
  const app = express();
  app.disable("x-powered-by");

  // Home calls with Content-Type text/plain, so no preflight; it still needs the allow-origin header.
  app.use((req, res, next) => {
    const origin = req.get("origin");
    if (origin && config.allowedOrigins.includes(origin)) {
      res.set("Access-Control-Allow-Origin", origin);
      res.set("Vary", "Origin");
    }
    next();
  });

  // Standalone: Express also serves the Home pages (copied into public/Home by `npm run sync-home`).
  app.use("/Home", express.static(path.join(__dirname, "..", "public", "Home"), { index: "index.html" }));
  app.get("/", (_req, res) => res.redirect("/Home/"));
  app.use("/tools", express.static(path.join(__dirname, "..", "public", "tools")));   // smmcApp-only pages (testEvents.html), never overwritten by sync-home

  app.use("/results", createResultsWeb({ db, config }));      // public series results, built to sit in an iframe
  app.get("/engine/engine.js", (_req, res) => res.type("js").sendFile(path.join(__dirname, "scoring", "engine.js")));   // the one scoring engine, for browsers

  app.use("/homedata", createHomeApi({ db, config }));          // public Home Data API (latest results, stats, lists, bootstrap)
  app.use("/live", createLiveApi({ db }));                      // public live results (events In Progress)
  app.use("/member-update", createMemberUpdate({ db }));       // public member update page (personal link from an email)
  app.use("/apply", createApplicationsWeb({ db, config, mail }));   // public membership application form and email links (nominate, vote, pay, view)
  app.use("/gateway", createGateway({ db, config, handlers, forward, mail }));
  app.get("/e/open", (req, res) => {   // open-tracking pixel in sent emails; always answers with the 1x1 gif
    try { require("./email").recordOpen(db, req.query.key); } catch (_) {}
    res.set("Cache-Control", "no-store").type("gif").send(require("./email").GIF);
  });
  app.get("/healthz", (_req, res) => res.json({ ok: true, version: require("../package.json").version }));
  return app;
}

module.exports = { createApp };
