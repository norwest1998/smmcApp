// Late results reminders and website contact form forwarding: run on demand (the daily jobs are started by the server).
const { checkAccess } = require("../access");
const fail = e => ({ success: false, error: "Error: " + (e.message || e) });

/** Admin: send the late results reminders due today now. dryRun = true only lists them. */
const runLateResults = async (p, ctx) => {
  try {
    checkAccess(ctx.db, ctx.user, "tracking", "Tracking", "w");
    if (!p.dryRun && !ctx.mail) throw new Error("Email is not set up: add SMTP_HOST, SMTP_USER, SMTP_PASS and MAIL_FROM to .env");
    return { success: true, ...(await require("../late-results").checkLateResults(ctx, { dryRun: !!p.dryRun })) };
  } catch (e) { return fail(e); }
};
/** Admin: read the mailbox for website contact form emails and forward the new ones to the committee now. */
const runWebQueries = async (p, ctx) => {
  try {
    checkAccess(ctx.db, ctx.user, "tracking", "Tracking", "w");
    if (!ctx.mail) throw new Error("Email is not set up: add SMTP_HOST, SMTP_USER, SMTP_PASS and MAIL_FROM to .env");
    return { success: true, ...(await require("../webquery").runWebQueries(ctx, ctx.readForms)) };   // readForms: tests pass their own mailbox reader
  } catch (e) { return fail(e); }
};
module.exports = { runLateResults, runWebQueries };
