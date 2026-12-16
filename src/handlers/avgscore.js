// Average score request actions: appendAvgScrReq (a member's request) and processAvgRequests (admin: run the checker now, or dry run).
const A = require("../avgscore");
const { checkAccess, audit } = require("../access");

const fail = e => ({ success: false, error: "Error: " + (e.message || e) });

function appendAvgScrReq(p, { db, user }) {
  try {
    checkAccess(db, user, "requests", "AvgScrReq", "w");
    const r = { ...(p.rowData || {}) };
    const m = db.prepare("SELECT email FROM members WHERE lower(trim(member_name)) = ?").get(String(r.memberName || "").trim().toLowerCase());
    r.memberEmail = m ? String(m.email || "").trim() : "";
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r.memberEmail)) return { error: "No valid email on file for this member" };
    if (Object.values(r).some(v => String(v).length > 200)) return { error: "Value too long" };
    if (A.limited(r.memberEmail)) return { error: "Too many requests. Please try later." };
    for (const f of Object.keys(r)) if (/^[=+\-@]/.test(String(r[f]))) r[f] = "'" + r[f];   // never a formula
    db.prepare(`INSERT INTO avg_score_requests (request_id, timestamp, member_name, member_email, boat_id, event_id, date, class, regatta_type, event_name, conflicting_regatta, conf_reg_id, status)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(r.requestId || "", r.timestamp || new Date().toISOString(), r.memberName || "", r.memberEmail, r.boatId || "", r.eventId || "", r.eventDate || "",
      r.boatClass || "", r.regattaType || "", r.eventName || "", r.conflictingRegatta || "", r.confRegId || "", r.status || "Received");
    audit(db, user, "append", "requests", "AvgScrReq", r.requestId, `appendAvgScrReq by ${r.memberName}`, "", r);
    return { status: "success", success: true, message: "Request successfully created.", requestId: r.requestId };
  } catch (e) { return fail(e); }
}

async function processAvgRequests(p, ctx) {
  try { return { success: true, dryRun: !!p.dryRun, results: await A.processPending(ctx, !!p.dryRun) }; } catch (e) { return fail(e); }
}
processAvgRequests.admin = true;

module.exports = { appendAvgScrReq, processAvgRequests };
