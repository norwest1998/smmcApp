// publishMatches (matchRacing.html): re-score and publish a match racing series. See src/matches.js.
const M = require("../matches");
const { checkAccess } = require("../access");

function publishMatches(p, { db, user, config }) {
  try {
    checkAccess(db, user, "racing", "Matches", "w");
    const summary = M.publishMatches(db, user, config, { seriesId: p.seriesId, season: p.season });
    return { success: true, status: "success", summary };
  } catch (e) { return { success: false, status: "error", message: e.message, error: "Error: " + e.message }; }
}

module.exports = { publishMatches };
