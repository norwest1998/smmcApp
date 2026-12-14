const express = require("express");
const { createGateway } = require("./gateway");

function createApp({ db, config, handlers = require("./handlers"), forward }) {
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

  app.use("/gateway", createGateway({ db, config, handlers, forward }));
  app.get("/healthz", (_req, res) => res.json({ ok: true }));
  return app;
}

module.exports = { createApp };
