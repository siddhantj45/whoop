# Whoop Dashboard (`whoop-api`)

## Overview

A **Node.js / Express** backend that integrates with the **WHOOP Developer API** via OAuth 2.0. It handles OAuth authorization, persists tokens to a local JSON file (no database), proxies WHOOP API endpoints, and serves a live dashboard UI showing today's recovery, sleep, HRV, and body metrics.

**Package name:** `whoop-api`  
**Version:** 1.0.0  
**Entry point:** `server.js`

---

## Tech stack

| Layer        | Choice                              |
|-------------|--------------------------------------|
| Runtime     | Node.js (CommonJS `require`)         |
| HTTP server | Express 4                            |
| HTTP client | Axios                                |
| Config      | dotenv (`.env` loaded at startup)    |
| Token store | `token.json` (local file via `utils/tokenStore.js`) |
| Dev reload  | nodemon (used by `npm start`)        |

---

## Project structure

```
Whoop/
├── server.js                   # Express app entry point
├── package.json
├── token.json                  # OAuth token file (auto-created; gitignore this)
├── controllers/
│   ├── whoop.js                # OAuth + WHOOP API proxy handlers
│   ├── dashboard.js            # Dashboard data endpoint (live API fetch)
│   └── webhook.js              # WHOOP webhook receiver (signature validation)
├── routers/
│   └── whoop.js                # All routes under /whoop
├── utils/
│   ├── whoopClient.js          # whoopGet() + token refresh logic
│   └── tokenStore.js           # Read/write token.json
└── public/
    ├── index.html              # Dashboard UI
    └── style.css               # Dashboard styles
```

---

## Configuration

`.env` file in project root:

| Variable              | Required | Purpose |
|-----------------------|----------|---------|
| `WHOOP_CLIENT_ID`     | Yes      | WHOOP OAuth client ID |
| `WHOOP_CLIENT_SECRET` | Yes      | WHOOP OAuth client secret (also used to verify webhook signatures) |
| `WHOOP_REDIRECT_URI`  | Yes      | Must match the redirect URI registered in the WHOOP developer portal |
| `PORT`                | No       | HTTP port (default **3333**) |
| `ROUTINE_WEBHOOK_URL` | To forward workouts | Private downstream URL for `workout.updated`. If unset, those events return 503 and nothing is forwarded. |
| `ROUTINE_WEBHOOK_SECRET` | To forward workouts | HMAC key for `X-Hub-Signature-256` on the downstream POST. Placeholder only — never commit a real value. If unset, those events return 503 and nothing is forwarded. |

---

## Token storage (`utils/tokenStore.js`)

Tokens are persisted to `token.json` in the project root — no database required. The file is read/written synchronously via `fs`. Add `token.json` to `.gitignore`.

```json
{
  "accessToken": "...",
  "refreshToken": "...",
  "expiresAt": "2026-05-03T12:00:00.000Z",
  "scope": "offline read:recovery ..."
}
```

---

## HTTP API

All routes are prefixed with **`/whoop`**.

| Method | Path                  | Description |
|--------|-----------------------|-------------|
| GET    | `/whoop/connect`      | Redirects browser to WHOOP OAuth authorization page |
| GET    | `/whoop/auth-url`     | Returns OAuth URL as JSON `{ url }` |
| GET    | `/whoop/callback`     | OAuth redirect handler — exchanges code for tokens, writes `token.json` |
| GET    | `/whoop/status`       | Returns `{ connected, expired, expiresAt, scope }` from `token.json` |
| GET    | `/whoop/profile`      | Proxies `GET /v2/user/profile/basic` |
| GET    | `/whoop/recovery`     | Proxies `GET /v2/recovery` (query params forwarded) |
| GET    | `/whoop/cycles`       | Proxies `GET /v2/cycle` (query params forwarded) |
| GET    | `/whoop/sleep`        | Proxies `GET /v2/activity/sleep` (query params forwarded) |
| GET    | `/whoop/workouts`     | Proxies `GET /v2/activity/workout` (query params forwarded) |
| GET    | `/whoop/body`         | Proxies `GET /v2/user/measurement/body` |
| POST   | `/whoop/webhook`      | Receives WHOOP webhook events (validates HMAC signature) |
| GET    | `/whoop/dashboard/data` | Fetches today's data live from all WHOOP APIs and returns it in a single response |

---

## Dashboard (`/whoop/dashboard/data`)

`controllers/dashboard.js` fetches **today's data live** from the WHOOP API on every request — no database reads or writes. It uses a local `fetchAll` paginator to collect all records from `today 00:00:00` onwards.

### Response shape

```json
{
  "profile": { "first_name": "...", "last_name": "..." },
  "body": { "height_meter": 1.80, "weight_kilogram": 74.5, "max_heart_rate": 187 },
  "latest": { "date", "score", "hrv", "rhr", "spo2" },
  "recoveries": [{ "date", "score", "hrv", "rhr", "spo2" }],
  "sleeps": [{ "date", "durationHours", "performance", "efficiency", "rem", "deepSleep", "light", "respiratoryRate" }],
  "workouts": [{ "id", "date", "sport", "strain", "avgHr", "maxHr", "kj", "distanceM", "end", "durationMin", "timezoneOffset", "scoreState", "zoneMinutes" }],
  "cycles": [{ "date", "strain", "avgHr", "kj" }]
}
```

- `latest` is the last recovery record for today (used to drive the ring UI)
- `sleeps` filters out naps (`nap: false`)
- `body` comes from `GET /v2/user/measurement/body`
- `workouts` stay newest-first (`workouts[0]` is the latest start). `date` is the start time. `id` is the WHOOP workout UUID (`w.id`) so a forwarded webhook can be matched to `GET /whoop/dashboard/data` (that route still requires `Authorization: Bearer <DASHBOARD_API_KEY>`). Added fields come from the v2 workout record: `end`, `durationMin` (`end` minus `start`, in minutes), `timezoneOffset`, `scoreState`, and `zoneMinutes` (`zone0`–`zone5`, minutes). `zoneMinutes` is `null` unless `scoreState` is `SCORED`.

---

## Dashboard UI (`public/index.html`)

A fullscreen dark-theme single-page dashboard served as a static file. Styles live in `public/style.css`.

- **Top bar:** live clock, date, connection status dot, user name
- **Left panel:** recovery score ring (color-coded green/yellow/red)
- **Right panel:** HRV, resting HR, SpO₂ metric cards
- **Bottom bar:** height, weight, max HR (body measurements)

Fetches `/whoop/dashboard/data` on load and refreshes every **5 minutes**.

---

## Token flow (`utils/whoopClient.js`)

1. `getValidToken()` reads `token.json`
2. If missing → throws (visit `/whoop/connect`)
3. If `now < expiresAt` → returns `accessToken`
4. If expired and `refreshToken` exists → calls WHOOP token endpoint with `grant_type=refresh_token`, writes updated token to `token.json`
5. If expired and no refresh token → throws (re-authorize)

---

## Webhook (`controllers/webhook.js`)

Validates the WHOOP v2 webhook signature: base64 HMAC-SHA256 of `X-WHOOP-Signature-Timestamp` + the raw body, keyed with `WHOOP_CLIENT_SECRET`. If that secret is unset, the route returns 401 and does not compute an HMAC. A bad or missing signature is 401 and is never forwarded. The WHOOP Developer Dashboard webhook URL is `https://whoop-gray.vercel.app/whoop/webhook` on the v2 model.

After a valid signature, `workout.updated` is POSTed to `ROUTINE_WEBHOOK_URL` before the handler responds. The body is only `{ "type", "id" }` with `Content-Type: application/json` and `X-Hub-Signature-256: sha256=<hex HMAC-SHA256 of those exact bytes>` using `ROUTINE_WEBHOOK_SECRET`. Downstream 2xx returns 200. A downstream error or the 5 second timeout returns 502 so WHOOP retries. If `ROUTINE_WEBHOOK_URL` or `ROUTINE_WEBHOOK_SECRET` is unset, the handler returns 503 and forwards nothing. Any other event type (for example `sleep.updated`) returns 200 and is not forwarded. Logs include type and id only. No event is stored.

---

## How to run

```bash
npm install
# Create .env with WHOOP_CLIENT_ID, WHOOP_CLIENT_SECRET, WHOOP_REDIRECT_URI
npm start        # nodemon server.js (auto-reload)
# or
npm run dev      # node server.js
```

**Typical flow**

1. Register an OAuth app in the WHOOP developer portal; set redirect URI to match `WHOOP_REDIRECT_URI`
2. Open `http://localhost:3333/whoop/connect` in a browser
3. Approve access — WHOOP redirects to `/whoop/callback` which writes `token.json`
4. Open `http://localhost:3333` to view the live dashboard
5. Call individual resource routes as needed (e.g. `/whoop/recovery`)

---

## Dependencies

| Package    | Purpose |
|------------|---------|
| `axios`    | HTTP client for OAuth and WHOOP API calls |
| `dotenv`   | `.env` loading |
| `express`  | Web server and routing |
| `nodemon`  | Dev auto-reload |
| `sequelize` / `sqlite3` | Listed in `package.json` but no longer used — safe to remove |
