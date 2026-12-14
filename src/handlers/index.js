// Gateway actions owned by Express. Each handler gets (payload, ctx) and returns a plain object,
// which is sent as JSON in the same shape Home's gw() expects ({ success, ... } or { error }).
// Add one file per function as it moves across, then enable its row in the routes table.
module.exports = {
  ping: require("./ping"),
};
