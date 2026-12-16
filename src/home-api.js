// Public Home Data API for the Home front page: GET /homedata?action=bootstrap (or POST with a JSON body). No sign-in, as on Apps Script.
const express = require("express");
const { homeData } = require("./handlers/home");

function createHomeApi({ db, config }) {
  const router = express.Router();
  router.get("/", (req, res) => res.json(homeData(db, config, { ...req.query })));
  router.post("/", express.text({ type: "*/*", limit: "1mb" }), (req, res) => {
    let p = {}; try { p = JSON.parse(req.body || "{}"); } catch (_) { return res.json({ error: "Invalid JSON" }); }
    res.json(homeData(db, config, { ...req.query, ...p }));
  });
  return router;
}
module.exports = { createHomeApi };
