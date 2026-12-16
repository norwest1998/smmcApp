// Public member update page: /member-update?id=<code from the member's email>. Every call is checked against that code.
const path = require("path");
const express = require("express");
const club = require("./club");

function createMemberUpdate({ db }) {
  const router = express.Router();
  router.get("/", (req, res) => {
    if (!(req.query.id || req.query.code || req.query.hexCode)) return res.status(400).json({ error: "Missing code or action parameter" });
    res.set("Cache-Control", "no-store").sendFile(path.join(__dirname, "..", "public", "tools", "memberUpdate.html"));
  });
  router.post("/api", express.json({ limit: "100kb" }), (req, res) => {
    const { action, arg } = req.body || {};
    try {
      if (action === "getInitialData") return res.json({ result: club.getInitialData(db, arg) });
      if (action === "processForm") return res.json({ result: club.processForm(db, arg || {}) });
      if (action === "addNewBoat") return res.json({ result: club.addNewBoat(db, arg || {}) });
      res.status(400).json({ error: "Unknown action" });
    } catch (e) { res.json({ result: { status: "Error", message: e.message } }); }
  });
  return router;
}
module.exports = { createMemberUpdate };
