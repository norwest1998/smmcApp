// Copies Sheets into SQLite, one migration phase at a time. Each run replaces the phase's tables.
const { convert } = require("./convert");

const PHASES = [
  ["settings", "users", "roles", "role_perms", "sheet_rules", "access_history", "audit_log", "login_log", "page_views"],
  ["members", "classes", "class_members", "committee", "committee_roles", "variables"],
  ["events", "regional_events"],
  ["applications", "application_tokens"],
  ["email_templates", "signatures", "email_drafts", "sent_emails", "email_tracking", "email_dashboard", "post_queue", "post_templates"],
  ["topics", "notes", "actions", "documents", "document_versions", "elections", "positions", "candidates", "nominations",
    "seconders", "acceptances", "vote_tokens", "vote_keys", "votes", "election_results", "weather_current",
    "weather_daily_forecast", "weather_hourly_forecast", "weather_hourly_actual", "weather_images"],
  ["racing_formats", "race_specs", "series", "series_entries", "avg_score_requests"],
  ["guest_registrations", "matches", "capture_drafts", "rounds"],   // rounds also fills races, results, series_scores
];

// Where tables that are not (only) in sheet_map come from.
const SPECIAL = {
  settings: ["audit", "Settings"],
  variables: ["members", "Variables"],
  rounds: ["results", "RaceResultsArchive"],
};

const LOG_TABS = ["AuditLog", "LoginLog", "PageViews"];

/** Returns find(domain, sheet) -> { id, headerRow }, using SchemaRegistry plus the sheets it does not list. */
async function createLocator(fetchGrid, env) {
  const need = name => {
    if (!env[name]) throw new Error(`${name} is not set in .env`);
    return env[name];
  };
  const config = need("CONFIG_SPREADSHEET_ID");
  const grid = await fetchGrid(config, "SchemaRegistry");
  const text = c => String(c?.formattedValue ?? "").trim();
  const head = (grid[0] || []).map(c => text(c).toLowerCase());
  const at = (row, name) => text(row[head.indexOf(name)]);
  const registry = new Map();
  for (const row of grid.slice(1)) {
    registry.set(`${at(row, "domain").toLowerCase()}/${at(row, "sheet")}`,
      { id: at(row, "spreadsheetid"), headerRow: Number(at(row, "header row")) || 1 });
  }

  return (domain, sheet) => {
    const one = id => ({ id, headerRow: 1 });
    const sameFileAs = key => {
      if (!registry.has(key)) throw new Error(`SchemaRegistry has no row for ${key}`);
      return one(registry.get(key).id);
    };
    if (domain === "audit" && LOG_TABS.includes(sheet)) return one(need("LOGS_SPREADSHEET_ID"));
    if (domain === "audit") return one(config);
    if (domain === "elections") return one(need("ELECTIONS_SPREADSHEET_ID"));
    if (domain === "email") return one(need("EMAIL_TEMPLATES_SPREADSHEET_ID"));
    if (domain === "weather") return one(need("WEATHER_SPREADSHEET_ID"));
    if (domain === "results" && sheet === "RaceResultsArchive") return one(need("RESULTS_ARCHIVE_SPREADSHEET_ID"));
    if (domain === "members" && ["Tracking", "Variables"].includes(sheet)) return sameFileAs("members/Members");
    if (domain === "calendar" && ["Regional Events", "CaptureDrafts"].includes(sheet)) return sameFileAs("calendar/Event Data");
    const found = registry.get(`${domain}/${sheet}`);
    if (!found) throw new Error(`SchemaRegistry has no row for ${domain}/${sheet}`);
    return found;
  };
}

const blank = c => !c?.effectiveValue || c.effectiveValue.boolValue === false || c.effectiveValue.stringValue === "";

/** Header names and non-empty data rows (with their Sheet row numbers). */
function split(grid, headerRow) {
  const headers = (grid[headerRow - 1] || []).map(c => String(c?.formattedValue ?? "").trim());
  const rows = grid.slice(headerRow)
    .map((cells, i) => ({ cells, row: headerRow + i + 1 }))
    .filter(r => !r.cells.every(blank));
  return { headers, rows };
}

/** One record per data row, keyed by column name. */
function records(db, table, map, { headers, rows }, report) {
  const types = Object.fromEntries(db.pragma(`table_info(${table})`).map(c => [c.name, c.type]));
  const wanted = map.map(m => ({ ...m, index: headers.indexOf(m.header.trim()) }));
  const missing = wanted.filter(m => m.index < 0).map(m => m.header);
  if (missing.length && headers.length) throw new Error(`${table}: Sheet has no column ${missing.join(", ")}`);
  const known = new Set(map.map(m => m.header.trim()));
  const extra = headers.filter(h => h && !known.has(h));
  if (extra.length) report.notes.push(`${table}: columns not imported: ${extra.join(", ")}`);
  return rows.map(({ cells, row }) => ({
    row,
    data: Object.fromEntries(wanted.map(m => [m.column_name, convert(cells[m.index], m.column_name, types[m.column_name])])),
  }));
}

/** Inserts a row. A row that breaks a constraint is reported, not inserted. */
function insert(db, table, data, row, report) {
  const cols = Object.keys(data);
  try {
    const out = db.prepare(`INSERT INTO ${table} (${cols.map(c => `"${c}"`).join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`)
      .run(cols.map(c => data[c]));
    report.counts[table] = (report.counts[table] || 0) + 1;
    return out.lastInsertRowid;
  } catch (e) {
    if (!String(e.code).startsWith("SQLITE_CONSTRAINT")) throw e;
    report.bad.push(`${table}: Sheet row ${row}: ${e.message}`);
    return null;
  }
}

/** Variables is a set of side-by-side lists. A column with no heading belongs to the one before it. */
function loadVariables(db, grid, report) {
  const names = [];
  (grid[0] || []).forEach((c, i) => {
    const h = String(c?.formattedValue ?? "").trim();
    names[i] = h || `${names[i - 1] || "Column"} (value)`;
  });
  grid.slice(1).forEach((cells, r) => cells.forEach((cell, i) => {
    const value = convert(cell, "value", "TEXT");
    if (value !== null) insert(db, "variables", { name: names[i] || `Column ${i + 1}`, position: r + 1, value }, r + 2, report);
  }));
}

/** RaceResultsArchive has one row per boat per race. */
function loadResults(db, sheet, report) {
  const col = name => {
    const i = sheet.headers.indexOf(name);
    if (i < 0) throw new Error(`RaceResultsArchive: Sheet has no column ${name}`);
    return i;
  };
  const rounds = new Map(), races = new Map(), scores = new Map();
  for (const { cells, row } of sheet.rows) {
    const get = (name, column, type = "TEXT") => convert(cells[col(name)], column, type);
    const eventId = get("EventID", "event_id");
    if (!eventId) { report.bad.push(`rounds: Sheet row ${row}: no EventID`); continue; }

    if (!rounds.has(eventId)) {
      rounds.set(eventId, insert(db, "rounds", {
        event_id: eventId, series_id: get("SeriesID", "series_id"), season: get("Season", "season"),
        round_no: get("SeriesRound", "round_no", "INTEGER"), regatta_name: get("RegattaName", "regatta_name"),
        regatta_type: get("RegattaType", "regatta_type"), class: get("Class", "class"),
        race_date: get("RaceDate", "race_date"), processed_date: get("ProcessedDate", "processed_date"),
        race_entries: get("RaceEntries", "race_entries", "INTEGER"), fleet_size: get("FleetSize", "fleet_size", "INTEGER"),
        validated: get("Validated", "validated", "INTEGER"), notes: get("Notes", "notes"),
      }, row, report));
    }
    const roundId = rounds.get(eventId);
    const raceNo = get("RaceNo", "race_no", "INTEGER");
    const raceKey = `${eventId}|${raceNo}`;
    if (!races.has(raceKey)) races.set(raceKey, insert(db, "races", { round_id: roundId, race_no: raceNo }, row, report));
    if (races.get(raceKey) === null) continue;

    const boat = { boat_id: get("BoatID", "boat_id"), sail_no: get("SailNo", "sail_no"), member_name: get("MemberName", "member_name") };
    const place = get("RacePos", "position");                    // a number, or DNS / DNF / DSQ
    const placed = /^\d+$/.test(place || "");
    const points = get("RacePoints", "points", "REAL");
    const inserted = insert(db, "results", {
      race_id: races.get(raceKey), ...boat,
      position: placed ? Number(place) : null, status: placed ? null : place,
      points, discard_points: get("DiscardPoints", "discard_points", "REAL"),
    }, row, report);
    if (inserted === null) continue;

    // The archive's total columns are per race, so a boat's round score is their sum.
    const key = JSON.stringify([eventId, boat.boat_id, boat.sail_no, boat.member_name]);
    const s = scores.get(key) || scores.set(key, {
      row, data: {
        round_id: roundId, ...boat, total_points: 0, total_discard: 0, cumulative_points: 0, top3_count: 0,
        discard_dependency: get("DiscardDependency", "discard_dependency", "REAL"),
      },
    }).get(key);
    s.data.total_points += Number(get("TotalPoints", "total_points", "REAL")) || 0;
    s.data.total_discard += Number(get("TotalDiscard", "total_discard", "REAL")) || 0;
    s.data.cumulative_points += Number(get("CumulativePoints", "cumulative_points", "REAL")) || 0;
    s.data.top3_count += Number(get("Top3PodiumCount", "top3_count", "INTEGER")) || 0;
  }
  for (const s of scores.values()) insert(db, "series_scores", s.data, s.row, report);
}

/**
 * Imports one phase. All or nothing: any bad row rolls the phase back unless skipBad is set.
 * fetchGrid(spreadsheetId, sheetName) resolves to rows of Sheets API cells.
 */
async function importPhase(db, phase, { fetchGrid, locate, dryRun = false, skipBad = false, force = false }) {
  const tables = PHASES[phase];
  if (!tables) throw new Error(`Unknown phase ${phase} (0-${PHASES.length - 1})`);
  const owned = db.prepare("SELECT action FROM routes WHERE phase = ? AND enabled = 1").all(phase);
  if (owned.length && !force && !dryRun) {
    throw new Error(`Phase ${phase} is live in Express (${owned.map(o => o.action).join(", ")}). ` +
      "Importing would overwrite SQLite with the old Sheet. Use --force only if you mean that.");
  }

  // Download everything first, so the database transaction is short.
  const sources = [];
  for (const table of tables) {
    const map = db.prepare("SELECT * FROM sheet_map WHERE table_name = ? ORDER BY position").all(table);
    const [domain, sheet] = SPECIAL[table] || [map[0].domain, map[0].sheet];
    const { id, headerRow } = locate(domain, sheet);
    sources.push({ table, map, headerRow, grid: await fetchGrid(id, sheet) });
  }

  const report = { counts: {}, bad: [], notes: [], saved: false };
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const { table, map, headerRow, grid } of sources) {
      report.counts[table] = 0;
      const data = split(grid, headerRow);
      if (table === "settings") {
        const put = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value");
        for (const { cells } of data.rows) {
          const key = convert(cells[0], "key", "TEXT");
          if (key) { put.run(key, convert(cells[1], "value", "TEXT") ?? ""); report.counts.settings++; }
        }
        continue;
      }
      db.exec(`DELETE FROM ${table}`);     // rounds cascades to races, results and series_scores
      if (table === "variables") loadVariables(db, grid, report);
      else if (table === "rounds") loadResults(db, data, report);
      else {
        const key = map.find(m => m.is_key)?.column_name;
        const rows = records(db, table, map, data, report);
        const noKey = key ? rows.filter(r => r.data[key] === null).length : 0;
        if (noKey) report.notes.push(`${table}: ${noKey} rows have a blank ${key}`);
        for (const { row, data: record } of rows) insert(db, table, record, row, report);
      }
    }
    report.saved = !dryRun && (skipBad || report.bad.length === 0);
    db.exec(report.saved ? "COMMIT" : "ROLLBACK");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return report;
}

module.exports = { PHASES, createLocator, importPhase };
