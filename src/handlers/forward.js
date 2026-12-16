// Home sends calls for the old back-end web apps as { action: "forward", target, method, body }.
// Standalone, nothing is forwarded: each target is a table of actions that Express answers itself.
const TARGETS = {
  fileGateway: ["scorePreview", "validateResults", "getEligibleBoats", "saveResultsFile", "listSubmissions", "getSubmission", "reprocessSubmission", "uploadNew",
    "listFolder", "readFile", "getResultsFile", "listErrorFiles", "requeueFile", "listBackgroundImages", "uploadNoticeBackground",
    "listChildren", "listRecursive", "fileMeta", "archiveFile", "updateFile"],
  calendar: ["getEvent", "setResults", "loadCapture", "saveCapture", "listLive", "getCaptureView", "exportToCalendar", "runRegionalConflicts"],
  seasonFixtures: ["generateSeasonFixtures", "confirmSeasonFixtures"],
  resultsScheduler: ["triggerResults"],
  emailGateway: ["fetchEmail", "sendNow", "stashAttachments", "resolveDriveFile", "checkReplies", "refreshDashboard", "createScheduledTrigger", "cancelScheduledTrigger", "svcSend"],
  documents: ["sendReviewNotification"],
  notes: ["drivesearch", "exportNoteSheet", "sendActionEmails"],
  clubManagement: ["markPaid", "updatePaidBatch", "sendUpdateRequest", "requestAllUpdates", "sendRenewals", "updateMember", "query", "resetMemberships"],
  emailTemplates: ["fetch", "append", "update", "delete"],
};

module.exports = async (p, ctx) => {
  const handlers = require("./index");
  const body = p.body || {};
  if (p.target === "calendar" && body.type === "calendar") return require("./calendar").calendarFeed(ctx.db);   // GET feed
  const action = String(body.action || "");
  if (p.target === "emailTemplates") return require("./email").templates(body, ctx);
  if (!TARGETS[p.target]) return { error: "Unknown target: " + p.target };
  if (!TARGETS[p.target].includes(action) || !handlers[action]) return { error: `Not built yet in smmcApp: ${p.target}/${action || "(no action)"}` };
  return handlers[action](body, ctx);
};
