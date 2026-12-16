// Public live results: GET /live (every event in progress) or /live?event=<hexKey>. No sign-in.
// An event is live while its Results value is "In Progress"; the scores come from the capture page's spectator snapshot (capture_drafts.view).
const express = require("express");
const s = v => String(v ?? "").trim();
const STALE_MS = 12 * 3600 * 1000;   // a draft not touched for 12 hours is not live (an event left In Progress by mistake)

function liveEvents(db, key, now = Date.now()) {
  const today = new Date(now).toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" });
  const rows = db.prepare(`SELECT e.hex_key, e.event_name, e.date, e.class, d.view, d.updated FROM events e LEFT JOIN capture_drafts d ON trim(d.hex_key) = trim(e.hex_key)
    WHERE lower(trim(e.results)) = 'in progress' ${key ? "AND trim(e.hex_key) = ?" : ""} ORDER BY e.date, e.start`).all(...(key ? [key] : []));
  return rows.filter(r => r.updated ? now - Number(r.updated) < STALE_MS : s(r.date).slice(0, 10) === today).map(r => {
    let v = {}; try { v = JSON.parse(r.view || "{}") || {}; } catch (_) {}
    return { id: s(r.hex_key), title: s(v.title) || s(r.event_name), date: s(v.date) || s(r.date).slice(0, 10), class: s(r.class), races: Number(v.races) || 0,
      handicaps: !!v.handicaps, updated: r.updated ? Number(r.updated) : null, rows: Array.isArray(v.rows) ? v.rows : [] };
  });
}

function createLiveApi({ db }) {
  const router = express.Router();
  router.get("/", (req, res) => {
    res.set("Cache-Control", "no-store");
    try { const events = liveEvents(db, s(req.query.event)); res.json({ success: true, live: events.length > 0, events }); }
    catch (e) { res.json({ success: false, live: false, events: [], error: e.message }); }
  });
  return router;
}
module.exports = { createLiveApi, liveEvents };
