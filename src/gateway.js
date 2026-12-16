const express = require("express");
const { verifyToken, callerOk } = require("./auth");

/**
 * Phase 0 gateway. Accepts the same calls Home makes to the Apps Script dataGateway:
 *   POST  text/plain JSON body { action, token, ... }   (gw)
 *   GET   ?action=...&token=...                        (gwGet)
 * Actions with an enabled handler are answered here; everything else is forwarded unchanged.
 */
function createGateway({ db, config, handlers, forward = fetch, mail }) {
  const router = express.Router();
  const isOwned = db.prepare("SELECT 1 FROM routes WHERE action = ? AND enabled = 1");
  const log = db.prepare(
    "INSERT INTO gateway_log (action, user_email, handled_by, status, ms, error) VALUES (?, ?, ?, ?, ?, ?)"
  );

  async function handle(req, res, payload, method) {
    const started = Date.now();
    const action = String(payload.action || "");
    const user = verifyToken(payload.token, config.tokenSecret);
    const handler = handlers[action];
    let handledBy = "apps-script", status = 200, error = null;

    try {
      if (config.standalone && !handler) {
        status = 404;
        return res.json({ error: `Not built yet in smmcApp: ${action || "(no action)"}` });
      }
      if (handler && (config.standalone || isOwned.get(action))) {
        handledBy = "express";
        let who = user;
        if (!handler.public) {
          const internal = !user && callerOk(payload, config);
          if (!internal) {
            // A signed token is not enough: the user must still exist, be active, and hold an active role.
            const u = user && db.prepare("SELECT * FROM users WHERE lower(email) = ? AND active = 1").get(String(user.email).toLowerCase());
            const role = u && db.prepare("SELECT active FROM roles WHERE lower(role) = ?").get(String(u.role).trim().toLowerCase());
            if (!u) { status = 401; return res.status(401).json({ code: "AUTH", error: "Unauthorized" }); }
            if (user.mc && action !== "changePassword") { status = 401; return res.status(401).json({ code: "AUTH", error: "Password change required" }); }
            if (role && role.active === 0) { status = 403; return res.status(403).json({ code: "FORBIDDEN", error: "Forbidden" }); }
            who = { ...user, role: String(u.role).trim().toLowerCase(), name: u.name };
            if (handler.admin && who.role !== "admin") { status = 403; return res.status(403).json({ code: "FORBIDDEN", error: "Forbidden" }); }
          }
        }
        return res.json(await handler(payload, { db, config, user: who, mail, fetch: forward }));
      }
      if (!config.appsScriptUrl) throw new Error("APPS_SCRIPT_GATEWAY_URL not set");
      const out = await forwardToAppsScript(forward, config.appsScriptUrl, method, payload, req.query);
      status = out.status;
      res.status(200).type("application/json").send(out.text);
    } catch (e) {
      status = 500; error = e.message;
      res.status(200).json({ error: "Server error: " + e.message });
    } finally {
      log.run(action, user && user.email || null, handledBy, status, Date.now() - started, error);
    }
  }

  router.post("/", express.text({ type: "*/*", limit: "10mb" }), (req, res) => {
    let payload = {};
    try { payload = JSON.parse(req.body || "{}"); } catch (_) { return res.json({ error: "Invalid JSON" }); }
    handle(req, res, payload, "POST");
  });
  router.get("/", (req, res) => handle(req, res, { ...req.query }, "GET"));
  return router;
}

/** Forwards to Apps Script. Its /exec answers with a 302 to googleusercontent.com, which fetch follows. */
async function forwardToAppsScript(forward, url, method, payload, query) {
  const r = method === "GET"
    ? await forward(url + "?" + new URLSearchParams(query).toString(), { redirect: "follow" })
    : await forward(url, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(payload),
        redirect: "follow",
      });
  return { status: r.status, text: await r.text() };
}

module.exports = { createGateway };
