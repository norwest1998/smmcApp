// Public membership application pages, reached from emails: /apply (form), /apply?token=... (nomination, vote, new member payment, committee view).
// Every call checks its own token; the application form itself is public and rate limited.
const fs = require("fs");
const path = require("path");
const express = require("express");
const A = require("./applications");
const { verifyToken } = require("./auth");

const DIR = path.join(__dirname, "..", "public", "apply");
const page = name => fs.readFileSync(path.join(DIR, name), "utf8");
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const render = (name, vars) => page(name).replace(/\{\{\{(\w+)\}\}\}/g, (_, k) => vars[k] ?? "").replace(/\{\{(\w+)\}\}/g, (_, k) => esc(vars[k]));
const message = text => `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>SMMC</title></head><body style="font-family:Arial,sans-serif;padding:24px"><p>${esc(text)}</p></body></html>`;

function limiter(max, windowMs) {
  const hits = new Map();
  return key => { const now = Date.now(), l = (hits.get(key) || []).filter(t => now - t < windowMs); l.push(now); hits.set(key, l); return l.length <= max; };
}

function createApplicationsWeb({ db, config, mail, fetch }) {
  const router = express.Router(), perIp = limiter(5, 36e5), overall = limiter(60, 36e5);
  const ctx = () => ({ db, config, mail, fetch, user: { email: "Admin AutoBot" } });

  router.get("/", (req, res) => {
    const q = req.query, token = String(q.token || "");
    res.set("Cache-Control", "no-store");
    if (q.action === "display") {                      // Home console drawer: committee members only, checked against their console login
      const u = verifyToken(String(q.userToken || ""), config.tokenSecret);
      const row = u && db.prepare("SELECT role FROM users WHERE lower(email) = ? AND active = 1").get(String(u.email).toLowerCase());
      if (!row || !(String(row.role).trim().toLowerCase() === "admin" || A.isCommitteeEmail(db, u.email))) return res.json({ error: "Application details are only available to committee members." });
      return res.json(A.details(db, token) || { error: "Application not found." });
    }
    if (!token) return res.type("html").send(page("form.html"));
    const view = A.readViewToken(config, token);
    if (view) {
      if (view.expires < Date.now() || !A.isCommitteeEmail(db, view.email)) return res.type("html").send(message("This link has expired or is for committee members only."));
      return showDetails(res, view.rowId);
    }
    const v = A.validate(db, token);
    if (!v.valid) return res.type("html").send(message(v.reason ? `The link is Invalid, Used or has Expired. (${v.reason})` : "The link is non compliant with this system."));
    const name = A.nameOf(v.app);
    if (v.type === "vote") return res.type("html").send(render("vote.html", { applicantName: name, committeeMember: v.cName, token }));
    if (v.type === "Nominating" || v.type === "Seconding") return res.type("html").send(render("nominate.html", { applicantName: name, committeeMember: v.cName, token }));
    if (v.type === "NewMemberPayment") return res.type("html").send(render("payment.html", { applicantName: name, token }));
    if (v.type === "Resubmit") {
      const nom = v.cName === "Nominator", cur = nom ? v.app.nominating_member_name : v.app.seconders_member_name, other = nom ? v.app.seconders_member_name : v.app.nominating_member_name;
      const opts = A.membersList(db).filter(n => n.toLowerCase() !== String(cur).toLowerCase() && n.toLowerCase() !== String(other).toLowerCase()).map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join("");
      return res.type("html").send(render("resubmit.html", { applicantName: name, roleLower: v.cName.toLowerCase(), memberOptions: opts, token }));
    }
    res.type("html").send(message("Unknown action."));
  });

  function showDetails(res, rowId) {
    const d = A.details(db, rowId);
    if (!d) return res.type("html").send(message("Application not found."));
    d.urgentNote = d.statusClass === "status-urgent" ? `<span class="urgent-note">⚠️ Requires attention, last updated: ${esc(d.lastUpdatedStr)}</span>` : "";
    res.type("html").send(render("detail.html", d));
  }

  router.post("/api", express.json({ limit: "200kb" }), async (req, res) => {
    const { action, arg } = req.body || {};
    try {
      switch (action) {
        case "getMembersList": return res.json({ result: A.membersList(db) });
        case "getBoatClasses": return res.json({ result: A.boatClasses(db) });
        case "submitApplication":
          if (!perIp(req.ip) || !overall("all")) return res.json({ result: { success: false, message: "Too many applications from this address. Please try again later." } });
          return res.json({ result: await A.submitApplication(ctx(), arg || {}) });
        case "handleNomination": return res.json({ result: await A.handleNomination(ctx(), arg || {}) });
        case "handleVote": return res.json({ result: await A.handleVote(ctx(), arg || {}) });
        case "handleResubmit": return res.json({ result: await A.handleResubmit(ctx(), arg || {}) });
        case "confirmNewMemberPayment": return res.json({ result: A.confirmNewMemberPayment(ctx(), arg) });
        default: return res.status(400).json({ error: "Unknown action" });
      }
    } catch (e) { res.json({ error: e.message }); }
  });
  return router;
}
module.exports = { createApplicationsWeb };
