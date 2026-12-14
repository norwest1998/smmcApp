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

## Home PC hosting

- Node 20+, `npm install --omit=dev`, then `pm2 start ecosystem.config.js && pm2 save && pm2 startup` (on Windows, use NSSM instead of `pm2 startup`).
- Public HTTPS via Cloudflare Tunnel (`cloudflared`) to `http://127.0.0.1:3000`. No router ports opened. The server only listens on 127.0.0.1.
- Off-site backup with Litestream to R2/Backblaze (`litestream.yml`). Test a restore before each phase cutover.
- Set the BIOS to power on after a power loss, and turn on automatic OS updates.
