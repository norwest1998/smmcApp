# smmcApp (SMMC v2)

Node + Express + SQLite backend that replaces the SMMC Apps Script projects and Google Sheets, one gateway function at a time.
Plan: [SMMC rewrite review](https://claude.ai/artifact/QuPrfg6y1AzgGpZsoErM4s).

## How it works (phase 0)

`POST /gateway` and `GET /gateway` accept exactly what Home's `gw()` / `gwGet()` send to the Apps Script dataGateway today.

- If the action has a handler in `src/handlers/` **and** an enabled row in the `routes` table, Express answers it from SQLite.
- Anything else is forwarded unchanged to `APPS_SCRIPT_GATEWAY_URL`, so Home keeps working while functions move across.
- Tokens use the same HMAC format as dataGateway. With the same `TOKEN_SECRET`, users stay logged in across both.
- Every call is logged in `gateway_log` with whether Express or Apps Script answered it.

Going live means changing one line in Home's `shared.js`: point `GATEWAY_URL` at `https://<your-domain>/gateway`.

## Moving a function across

1. Add a migration in `migrations/` for its tables and a handler in `src/handlers/` (same action name and JSON shape).
2. Import the Sheet's data and check the handler matches the Apps Script answer.
3. Freeze the Sheet, run a final import, then `INSERT INTO routes (action, phase) VALUES ('<action>', <n>)`.
4. Set the Sheet to view-only. To roll back: `UPDATE routes SET enabled = 0 WHERE action = '<action>'`.

Each table has one owner at a time, Sheets or SQLite, never both writing.

## Run locally

```bash
cp .env.example .env   # fill in values
npm install
npm test
npm run dev            # http://127.0.0.1:3000/gateway?action=ping
```

## Importing Sheet data

1. In Google Cloud, enable the Sheets API, create a service account and save its key as `service-account.json`.
2. Share each spreadsheet with the service account's email as Viewer, and fill in the import settings in `.env`.
3. `npm run import -- 1 --dry-run`, fix anything listed as BAD in the Sheet, then run it without `--dry-run`.

Each run replaces that phase's tables. A phase with enabled routes is refused unless `--force` is given.

## Switching login over

1. Set `TOKEN_SECRET` and `INTERNAL_KEY` in `.env` to the same values as Apps Script, and the `SMTP_*` settings for email codes.
2. `npm run check-login -- you@example.com your-password` should say MATCH.
3. Turn on one action at a time, starting with `passwordLogin`, and test it from Home:
   `sqlite3 data/smmc.db "UPDATE routes SET enabled = 1 WHERE action = 'passwordLogin'"` (no sqlite3? use `node -e` with better-sqlite3).
   Turn it back to 0 to roll back. The six actions are passwordLogin, requestCode, verifyCode, login, changePassword, trackPageView.
4. Until `users`, `login_log` and `page_views` are switched over, Apps Script and Express each write their own copy. Re-run `npm run import -- 0` after any change made on the Apps Script side.

## Standalone mode (no Apps Script)

Set `STANDALONE=1` in `.env`. Express then answers every action it has a handler for, never forwards to Apps Script, and returns "Not built yet" for the rest. It also serves the Home pages, so the whole site runs from one address.

1. `git clone` the Home repo somewhere, then `npm run sync-home -- <that folder>` copies it into `public/Home` and points its `GATEWAY_URL` at `/gateway`. Run it again whenever Home changes.
2. Set `TOKEN_SECRET`, `INTERNAL_KEY` and the `SMTP_*` lines in `.env`, `npm start`, then open http://127.0.0.1:3000/ and sign in.
3. Data actions (fetch, search, append, update, delete, batchWrite, batchFetch, auditTail, getRegistry, getRoles) use the same role rules as Apps Script and write audit rows. A failed batchWrite saves none of its ops.

Also built: users, access config, login and usage logs, "My details", and password setup links (set `LOGIN_URL` in `.env` if the site is not at http://localhost:3000).

Not built yet: match racing publish, AI race report, files, email, results scoring, weather, calendar sync, Facebook. The results archive (`results/RaceResultsArchive`) is split across four tables and is not served yet.

## Scoring engine

All scoring rules (round scoring, RRS A8 ranking, discards, handicap adjustments, participation weighting, A9 averages, series overall, match racing, results-file validation) live in ONE file: `src/scoring/engine.js`. It has no database or Google code, so the same file runs in Node, in the browser and in Apps Script.

- The server, the capture pages' preview, validation, saving a round and the public series page all call it. Stored rounds (including the history imported from Sheets) are re-scored from their finishing order, so every number comes from the same rules.
- `npm run sync-home` puts the engine into `public/Home/racingScores.js`. Home's pages keep using `RacingScoring`; they now get the whole engine.
- Other platforms: `npm run engine:export -- <folder>` writes `racingScores.js` there (paste it into the Apps Script project too). `npm run engine:check -- <folder>` fails if a copy differs. Never edit a copy.
- `npm run check-scores [-- <seriesId>]` re-scores every imported round and lists race scores that differ from the old Sheets.
- Actions (through Home's `fileGateway` target): `scorePreview`, `validateResults`, `getEligibleBoats`, `saveResultsFile` (validates, scores and stores; running it again for an event is a correction). `seriesStandings` for signed-in pages.

### Series results page (replaces the published sheets)

Public, no sign-in: `/results` (list), `/results/series/<seriesId>?season=2026-27`, `.../<seriesId>.json`. Embed it:

```html
<iframe src="https://YOUR-SITE/results/series/SERIES_ID?embed=1" data-smmc-results
        style="width:100%;border:0;min-height:400px" loading="lazy"></iframe>
<script src="https://YOUR-SITE/results/embed.js"></script>
```

The second line is optional: it resizes the iframe to fit. Put the club website's address in `EMBED_ORIGINS` in `.env` (comma separated, or `*`), otherwise browsers refuse to show the page inside it.

## Sending members and boats to the RYA Portal

1. A State admin switches the club's Members and Boats to Feed, and a club admin makes a key with **Members**, **Boats** and **Read status** (Portal > Data and keys). Put both values in `.env` as `RYA_FEED_URL` and `RYA_FEED_KEY`.
2. `npm run send-members` lists what would go and what to check. Nothing is sent. Look at how names were split into given and family names, and at boats with no hull number.
3. `npm run send-members -- --send` sends it. After that, set `RYA_JOBS=1` to send changes each day.

Boats go after members, and only the active boats of members who were sent. Each finds its owner by the member's name here.

Members who become inactive are ended in the Portal, and their boats leave the club's list. If that is more than a quarter of the list, nobody is ended until a person runs it with `--allow-many`. Emergency contacts are never sent.

## Home PC hosting

- Node 22+, `npm install --omit=dev`, then `pm2 start ecosystem.config.js && pm2 save && pm2 startup` (on Windows, use NSSM instead of `pm2 startup`).
- Public HTTPS via Cloudflare Tunnel (`cloudflared`) to `http://127.0.0.1:3000`. No router ports opened. The server only listens on 127.0.0.1.
- Off-site backup with Litestream to R2/Backblaze (`litestream.yml`). Test a restore before each phase cutover.
- Set the BIOS to power on after a power loss, and turn on automatic OS updates.

### Re-scoring stored rounds
`npm run check-scores` lists stored race scores that differ from the engine. `npm run rescore` shows what would change; `npm run rescore -- --apply` backs up the database file, rewrites `results.points`, `discard_points` and `series_scores`, and writes an audit_log row per round with the old and new scores. Stop Express first.
