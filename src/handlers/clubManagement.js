// Club management (Members page): paid status, update requests, renewals, member search. Reached by Home as forward target clubManagement.
const club = require("../club");
const { checkAccess } = require("../access");
const ok = (f, mode = "w") => async (p, ctx) => { try { checkAccess(ctx.db, ctx.user, "members", "Members", mode); return await f(p, ctx); } catch (e) { return { error: e.message }; } };

module.exports = {
  markPaid: ok(async (p, ctx) => ({ success: true, message: await club.markPaid(ctx, p) })),
  updatePaidBatch: ok(async (p, ctx) => ({ success: true, count: await club.updatePaidBatch(ctx, p.updates) })),
  sendUpdateRequest: ok(async (p, ctx) => club.sendUpdateRequest(ctx, { row: p.row, id: p.id })),
  requestAllUpdates: ok(async (p, ctx) => ({ success: true, ...(await club.sendAll(ctx, false)) })),
  sendRenewals: ok(async (p, ctx) => ({ success: true, ...(await club.sendAll(ctx, true)) })),
  updateMember: ok(async (p, ctx) => { club.updateMember(ctx, p); return { success: true }; }),
  query: ok(async (p, ctx) => ({ success: true, message: await club.queryMembers(ctx, p.query) }), "r"),
  resetMemberships: ok(async (p, ctx) => ({ success: true, reset: club.resetMemberships(ctx) })),
};
