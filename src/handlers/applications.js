// Membership applications, committee side: details for the console, re-evaluating an application after its sheet fields were edited, the timed job on demand.
const A = require("../applications");
const { checkAccess } = require("../access");

const ctxOf = ctx => ({ ...ctx, mail: ctx.mail, user: ctx.user });

/** Re-runs the status engine for one application (after a nomination date, vote list or approval was edited by hand). */
async function processApplication(p, ctx) {
  try {
    checkAccess(ctx.db, ctx.user, "apps", "Membership Applications", "w");
    const a = A.byRowId(ctx.db, p.rowId);
    if (!a) return { error: "Application not found" };
    const status = await A.updateNominationStatus(ctxOf(ctx), p.rowId);
    if (status === A.S.AWAITING) await A.checkForFinalApproval(ctxOf(ctx), p.rowId);
    else if (p.checkApproval) await A.checkForFinalApproval(ctxOf(ctx), p.rowId);
    return { success: true, status: A.byRowId(ctx.db, p.rowId).status };
  } catch (e) { return { error: e.message }; }
}

function applicationDetails(p, ctx) {
  try {
    checkAccess(ctx.db, ctx.user, "apps", "Membership Applications", "r");
    const d = A.details(ctx.db, p.rowId);
    return d ? { success: true, details: d } : { error: "Application not found" };
  } catch (e) { return { error: e.message }; }
}

/** Cancels, expires and reminds now instead of waiting for the hourly job. */
async function runApplicationJobs(p, ctx) {
  try { return { success: true, ...(await A.runDue(ctxOf(ctx))) }; } catch (e) { return { error: e.message }; }
}
processApplication.admin = runApplicationJobs.admin = true;
module.exports = { processApplication, applicationDetails, runApplicationJobs };
