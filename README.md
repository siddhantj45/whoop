# Whoop Dashboard

A Node.js/Express app that connects to the [WHOOP Developer API](https://developer.whoop.com) via OAuth 2.0 and serves a live personal health dashboard.

**Live:** [whoop-gray.vercel.app](https://whoop-gray.vercel.app)

## Features

- OAuth 2.0 authorization with WHOOP
- Auto-refreshes access tokens on expiry
- Live dashboard showing today's recovery, sleep, HRV, resting HR, SpO₂, and workouts
- REST endpoints to query individual WHOOP data streams
- Webhook receiver with HMAC signature validation, forwarding `workout.updated` to a signed private webhook

## Tech stack

| Layer     | Choice                        |
|-----------|-------------------------------|
| Runtime   | Node.js (CommonJS)            |
| Server    | Express 4                     |
| Database  | Postgres via Neon (Sequelize) |
| Hosting   | Vercel (serverless)           |
| HTTP client | Axios                       |

## Getting started

### 1. Clone and install

```bash
git clone https://github.com/siddhantj45/whoop.git
cd whoop
npm install
```

### 2. Create a WHOOP developer app

Register at [developer.whoop.com](https://developer.whoop.com) and set your redirect URI to `http://localhost:3333/whoop/callback`.

### 3. Configure environment variables

Create a `.env` file (never commit it; `.env` is gitignored):

```env
WHOOP_CLIENT_ID=your_client_id
WHOOP_CLIENT_SECRET=your_client_secret
WHOOP_REDIRECT_URI=http://localhost:3333/whoop/callback
DATABASE_URL=your_postgres_connection_string
DASHBOARD_API_KEY=choose_a_long_random_key
ROUTINE_WEBHOOK_URL=https://example.com/routine/webhook
ROUTINE_WEBHOOK_SECRET=choose_a_long_random_secret
```

`DASHBOARD_API_KEY` is the dashboard password. Protected routes fail closed with HTTP 503 if it is unset. Rotating it signs everyone out.

`ROUTINE_WEBHOOK_URL` and `ROUTINE_WEBHOOK_SECRET` are the private downstream webhook and its HMAC key. If either is unset, `workout.updated` events return 503 and nothing is forwarded.

### 4. Run locally

```bash
npm run dev
```

Open `http://localhost:3333/login`, enter `DASHBOARD_API_KEY`, then visit `http://localhost:3333/whoop/connect` to authorize WHOOP. The dashboard is at `http://localhost:3333`.

## Authentication

Two ways to authenticate:

- Browser session. `POST /login` with form field `key`. On success the response sets cookie `wsess` (`HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, 90 days). The value is an expiry timestamp plus an HMAC-SHA256 of that timestamp, keyed with `DASHBOARD_API_KEY`. `GET /logout` clears it.
- API key. `Authorization: Bearer <DASHBOARD_API_KEY>`. The comparison is constant-time.

HTML pages `/` and `/new` redirect to `/login` when the cookie is missing. API routes return `401` JSON. `GET /login` is the password form (styled with `/style.css`).

| Method | Path | Auth |
|--------|------|------|
| `GET` | `/`, `/new` | Session cookie or bearer, else redirect to `/login` |
| `GET` | `/login` | Public |
| `POST` | `/login` | Public; checks the key |
| `GET` | `/logout` | Public; clears the session cookie |
| `GET` | `/new/data` | Session cookie or bearer, else `401` |
| `GET` | `/whoop/dashboard/data`, `/whoop/profile`, `/whoop/recovery`, `/whoop/cycles`, `/whoop/sleep`, `/whoop/workouts`, `/whoop/body`, `/whoop/status`, `/whoop/auth-url`, `/whoop/connect` | Session cookie or bearer, else `401` |
| `GET` | `/whoop/callback` | Public. `GET /whoop/connect` and `GET /whoop/auth-url` store the OAuth `state` in a short-lived `HttpOnly` `Secure` `SameSite=Lax` cookie. The callback rejects a missing or mismatched `state` before it writes a token. |
| `POST` | `/whoop/webhook` | WHOOP HMAC signature only (no dashboard key) |
| `GET` | `/style.css`, `/mock.css`, `/room.js` | Public static files |

Call the data API from a script:

```bash
curl -H "Authorization: Bearer $DASHBOARD_API_KEY" "https://whoop-gray.vercel.app/whoop/dashboard/data?since=..."
```

## API endpoints

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/whoop/connect` | Redirects to WHOOP OAuth authorization |
| `GET` | `/whoop/callback` | OAuth callback — exchanges code for tokens |
| `GET` | `/whoop/status` | Returns connection status and token expiry |
| `GET` | `/whoop/dashboard/data` | Combined dashboard payload. Optional `since` is an ISO UTC lower bound. Workouts default to 24 hours ago. Sleep, recovery, and cycle default to 36 hours ago, and a recent `since` still looks back 36 hours so last night is included. A historical `since` returns every matching record, paging through WHOOP as needed. |
| `GET` | `/whoop/profile` | Basic profile (name only, no email) |
| `GET` | `/whoop/recovery` | Recovery scores |
| `GET` | `/whoop/sleep` | Sleep records |
| `GET` | `/whoop/workouts` | Workout records |
| `GET` | `/whoop/cycles` | Cycle strain data |
| `GET` | `/whoop/body` | Body measurements |
| `POST` | `/whoop/webhook` | WHOOP webhook receiver (HMAC only) |

### WHOOP webhook

`POST /whoop/webhook` checks `X-WHOOP-Signature`, a base64 HMAC-SHA256 of `X-WHOOP-Signature-Timestamp` concatenated with the raw body, keyed with `WHOOP_CLIENT_SECRET`. In the WHOOP Developer Dashboard, register this URL on the v2 model: `https://whoop-gray.vercel.app/whoop/webhook`.

A valid `workout.updated` event is forwarded to `ROUTINE_WEBHOOK_URL` before this route responds. The downstream JSON is only `{ "type", "id" }` (no `user_id`, `trace_id`, or scores) with `Content-Type: application/json` and `X-Hub-Signature-256: sha256=<hex HMAC-SHA256 of those exact bytes>` keyed with `ROUTINE_WEBHOOK_SECRET`. The forward times out after 5 seconds.

| Result | Response |
|--------|----------|
| Downstream 2xx | 200 |
| Downstream error or timeout | 502, so WHOOP retries |
| `ROUTINE_WEBHOOK_URL` or `ROUTINE_WEBHOOK_SECRET` unset | 503, nothing forwarded |
| Any other event type | 200, nothing forwarded |
| Missing or invalid signature, or `WHOOP_CLIENT_SECRET` unset | 401, nothing forwarded |

The workout `id` must be a string of 1–128 letters, digits, or hyphens. Anything else is rejected with 400 and is not forwarded.

### Sleep, recovery, and cycle history

`sleeps`, `recoveries`, and `cycles` honor `since` the same way `workouts` does, newest-first. Existing fields are unchanged. Each sleep also includes:

| Field | Type | WHOOP source |
|-------|------|----------------|
| `end` | ISO UTC string | `end` |
| `id` | string | sleep `id` |
| `nap` | boolean | `nap` |
| `scoreState` | string | `score_state` (`SCORED`, `PENDING_SCORE`, or `UNSCORABLE`) |

Each recovery also includes `id`, the related sleep id (`sleep_id`). Naps are included so calendar consumers can tell them apart with `nap`.

### Workout objects

`workouts` on `GET /whoop/dashboard/data` stays newest-first. Existing fields are unchanged (`date` is the start time). Each item also includes:

| Field | Type | WHOOP source |
|-------|------|----------------|
| `id` | string | workout `id` (UUID). Matches `id` on a forwarded `workout.updated` webhook. |
| `end` | ISO UTC string | `end` |
| `durationMin` | number | `end` minus `start`, in minutes |
| `timezoneOffset` | string | `timezone_offset` (`+hh:mm`, `-hh:mm`, or `Z`) |
| `scoreState` | string | `score_state` (`SCORED`, `PENDING_SCORE`, or `UNSCORABLE`) |
| `zoneMinutes` | object or `null` | `score.zone_durations` (`zone_zero_milli`–`zone_five_milli`) converted to minutes as `zone0`–`zone5`. `null` unless `scoreState` is `SCORED`. |

```json
{
  "id": "ecfc6a15-4661-442f-a9a4-f160dd7afae8",
  "date": "2022-04-24T02:25:44.774Z",
  "sport": "running",
  "strain": 8.2463,
  "avgHr": 123,
  "maxHr": 146,
  "kj": 1569.34033203125,
  "distanceM": 1772.77035916,
  "end": "2022-04-24T10:25:44.774Z",
  "durationMin": 480,
  "timezoneOffset": "-05:00",
  "scoreState": "SCORED",
  "zoneMinutes": { "zone0": 5, "zone1": 10, "zone2": 15, "zone3": 15, "zone4": 10, "zone5": 5 }
}
```

## Deploying to Vercel

1. Push to GitHub
2. Import the repo in [Vercel](https://vercel.com)
3. Add environment variables for both Production and Preview: `WHOOP_CLIENT_ID`, `WHOOP_CLIENT_SECRET`, `WHOOP_REDIRECT_URI`, `DATABASE_URL`, `DASHBOARD_API_KEY`, `ROUTINE_WEBHOOK_URL`, and `ROUTINE_WEBHOOK_SECRET`. Do not commit the key or the webhook secret.
4. Deploy, then update your WHOOP app's redirect URI to `https://<your-vercel-url>/whoop/callback`
5. Open `https://<your-vercel-url>/login`, then visit `https://<your-vercel-url>/whoop/connect` to authorize
