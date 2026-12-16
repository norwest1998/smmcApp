// Gateway actions owned by Express. Each handler gets (payload, ctx) and returns a plain object,
// which is sent as JSON in the same shape Home's gw() expects ({ success, ... } or { error }).
// Add one file per function as it moves across, then enable its row in the routes table.
const elections = require("./elections");
const { tick: _t, OUT: _o, ...electionActions } = elections;   // tick and OUT are not gateway actions
const { pwdHash: _p, uaLabel: _u, ...loginActions } = require("./login");   // helpers, not actions
const { weatherFor: _w, ...reportActions } = require("./report");
const { parseChangelog: _c, ...versionActions } = require("./version");
const { uploadDocument: _ud, ...documentActions } = require("./documents");   // uploadDocument is reached via uploadNew
const { templates: _tm, ...emailActions } = require("./email");   // templates is reached via forward
const { calendarFeed: _f, markProcessed: _m, toDate: _d, ...calendarActions } = require("./calendar");   // feed is served via forward

module.exports = {
  ping: require("./ping"),
  forward: require("./forward"),
  ...loginActions,
  ...require("./data"),
  ...require("./admin"),
  ...require("./results"),
  ...calendarActions,
  ...reportActions,
  ...require("./home"),
  ...require("./files"),
  ...require("./weather"),
  ...versionActions,
  ...electionActions,
  ...require("./matches"),                                     // match racing publish
  ...require("./seriesRegistration"),                          // series registration (members enter and withdraw)
  ...require("./avgscore"),                                    // average score requests
  ...require("./notes"),                                       // notes: Drive search, export to Sheet, action emails
  ...documentActions,                                          // document management (Drive tree, sync, archive, review email)
  ...emailActions,                                             // email management (send, schedule, attachments, tracking)
  ...require("./dailyEmail"),                                  // late results reminders and web query forwarding (run now)
  ...require("./applications"),                               // membership applications (details, re-evaluate, run the timed job)
  ...require("./clubManagement"),                              // club management (paid, renewals, update requests, member search)
  ...require("./facebook"),                                    // Facebook posting (preview, run queue, backgrounds)
  ...require("./arya"),                                       // ARYA (mySailingResults) event upload
  runRegionalConflicts: require("./regionalConflicts"),
  exportToCalendar: require("./calendarSync").exportToCalendar,
  generateSeasonFixtures: require("./fixtures").generateSeasonFixtures,
  confirmSeasonFixtures: require("./fixtures").confirmSeasonFixtures,
};
