# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev    # start with nodemon (auto-reload)
npm start      # start without auto-reload
npm test       # node --test
```

No linter is configured. Tests use the Node.js test runner (`npm test`).

## Environment variables

Set in `.env` (placeholders only; never commit real values):

| Variable | Purpose |
|---|---|
| `WHOOP_CLIENT_ID` | WHOOP OAuth client ID |
| `WHOOP_CLIENT_SECRET` | WHOOP OAuth client secret (also used to validate webhook HMAC signatures) |
| `WHOOP_REDIRECT_URI` | Must match the redirect URI registered in the WHOOP developer portal |
| `DATABASE_URL` | Neon Postgres connection string |
| `ROUTINE_WEBHOOK_URL` | Private URL that receives forwarded `workout.updated` events. If unset, those events return 503 and nothing is forwarded. |
| `ROUTINE_WEBHOOK_SECRET` | HMAC key for the downstream `X-Hub-Signature-256` header. If unset, `workout.updated` events return 503 and nothing is forwarded. |

## Architecture

**Single-user personal dashboard.** The app connects one WHOOP account via OAuth 2.0, persists exactly one token row in Postgres, and serves a fullscreen dark-theme dashboard at `/`.

### Request flow

```
Browser → Express (server.js)
           └── /whoop/* → routers/whoop.js
                           ├── controllers/whoop.js    (OAuth + per-resource proxy)
                           ├── controllers/dashboard.js (aggregated today's data)
                           └── controllers/webhook.js   (HMAC-validated event receiver)
```

All WHOOP API calls go through `utils/whoopClient.js → whoopGet()`, which calls `getValidToken()` before every request. `getValidToken()` automatically refreshes an expired access token using the stored refresh token and updates the DB row in place.

### Token storage

`models/WhoopToken.js` is a Sequelize model backed by Neon Postgres. There is always at most one row — `callback` runs `WhoopToken.destroy({ where: {} })` before creating a new one. The model is synced at startup via `db.sync()` in `server.js`.

### Dashboard data (`/whoop/dashboard/data`)

`controllers/dashboard.js` fetches live WHOOP data on every request (no caching). Optional `since` is applied to workouts, sleeps, recoveries, and cycles. Sleep, recovery, and cycle keep a 36-hour floor so a local-midnight `since` still includes last night. It uses a local `fetchAll` paginator that follows `next_token` cursors. All six WHOOP endpoints are fetched in parallel via `Promise.all`. The UI at `views/index.html` polls this endpoint every 5 minutes.

### Webhook

`controllers/webhook.js` validates `x-whoop-signature` (base64 HMAC-SHA256 over `x-whoop-signature-timestamp` + raw body, using `WHOOP_CLIENT_SECRET`). If that secret is unset, the route rejects the request and does not compute an HMAC. Raw body accumulation happens in a middleware in `server.js` before `express.json()`. The route stays HMAC-only (no dashboard key).

The WHOOP Developer Dashboard webhook URL is `https://whoop-gray.vercel.app/whoop/webhook` on the v2 model (`{ user_id, id, type, trace_id }`). After a valid signature, only `workout.updated` is forwarded to `ROUTINE_WEBHOOK_URL`. The downstream body is exactly `{ "type", "id" }`, signed `X-Hub-Signature-256: sha256=<hex HMAC-SHA256 of those bytes>` with `ROUTINE_WEBHOOK_SECRET`. The handler awaits that POST (5s timeout) before responding: 200 on downstream 2xx, 502 on failure or timeout so WHOOP retries, 503 if the downstream URL or secret is unset. Other event types return 200 and are not forwarded. Logs include only type and id.

### Deployment

Hosted on Vercel as a single serverless function (`vercel.json` routes all traffic to `server.js`). The `@vercel/node` builder with `bundle: false` is used.
