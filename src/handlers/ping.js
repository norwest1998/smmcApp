// Health check, public. Lets Home and the system health page confirm Express is up.
module.exports = Object.assign(
  (_payload, ctx) => ({ success: true, server: "smmcApp", time: new Date().toISOString(), db: !!ctx.db.open }),
  { public: true }
);
