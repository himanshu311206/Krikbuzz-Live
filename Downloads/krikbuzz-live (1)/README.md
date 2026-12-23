# Krikbuzz Live — AI-Powered Real-Time Cricket Match Centre

A full-stack cricket match centre built with React/Vite, Express, MongoDB, Socket.IO and optional Gemini AI. The `demo` match is driven by a server-side delivery simulator; balls are persisted before broadcast.

## Features implemented

- Responsive live scoreboard, ball feed, fan chat, prediction controls, leaderboard and Ask the Match UI.
- JWT signup/login, bcrypt password hashing, `fan` and `admin` roles, protected prediction/chat/simulation endpoints.
- MongoDB models and indexes for users, matches, balls, predictions and chat messages.
- Demo match simulator (default 2.5-second interval), increasing sequence numbers, legal-ball over calculation, wides/no-balls as illegal deliveries.
- Socket.IO on `/ws`, match rooms, reconnect replay from MongoDB, ball/commentary/chat/leaderboard events.
- Prediction uniqueness and 10/3/0 scoring helper; scoring is triggered when an over completes.
- Server-side chat rate limit and moderation; Gemini-backed moderation/commentary when configured with keyword/factual fallback.
- Ask the Match returns answers from backend match/ball records and explicitly declines unsupported questions.
- Health endpoint, validation, security headers, centralized error handling and graceful shutdown.

## Requirements

- Node.js 20+
- MongoDB 6+ (local or Atlas)
- Optional Gemini API key for LLM commentary/moderation (the app runs without it)

## Run locally

```bash
cp server/.env.example server/.env
# Set MONGODB_URI and a strong JWT_SECRET in server/.env
npm install
npm run dev
```

Frontend: http://localhost:5173  
Backend: http://localhost:5000  
Health: http://localhost:5000/api/health

The root `npm run dev` starts both workspaces. To run separately use `npm run dev:server` and `npm run dev:client`.

## Environment variables

| Variable | Required | Description |
|---|---:|---|
| `PORT` | no | API port (default 5000) |
| `MONGODB_URI` | yes | MongoDB connection string |
| `JWT_SECRET` | yes | Long random signing secret |
| `JWT_EXPIRES_IN` | no | Token expiry (default 7d) |
| `CLIENT_ORIGIN` | no | Comma-separated allowed frontend origins |
| `GEMINI_API_KEY` | no | Enables Gemini commentary and moderation |
| `SIMULATOR_INTERVAL_MS` | no | Delivery interval, minimum 1000 ms |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | no | Creates initial admin if absent; change defaults immediately |

## API

- `GET /api/health`
- `POST /api/auth/signup` `{name,email,password}`
- `POST /api/auth/login` `{email,password}`
- `GET /api/matches`
- `GET /api/matches/:id/balls?since=0` → `{balls:[]}`
- `POST /api/matches/:id/predictions` (Bearer token) `{innings,over,bucket}`
- `GET /api/matches/:id/leaderboard`
- `GET /api/matches/:id/chat`
- `POST /api/matches/:id/chat` (Bearer token) `{text}`
- `POST /api/matches/:id/ask` `{question}` → `{answer}`
- `POST /api/matches/:id/simulate` (admin Bearer token)

## WebSocket

Socket.IO endpoint: `/ws?matchId=demo&since=0`. Events arrive on `match:event` with `type` values `ball`, `commentary`, `chat` or `leaderboard`. Ball events include `seq`, innings, over, ball, runs, wickets, extras and totalRuns. The server replays stored balls with sequence greater than `since` in ascending order.

## Admin

On first startup, an admin user is created from `ADMIN_EMAIL` and `ADMIN_PASSWORD` if that email does not exist. The client does not expose a role selector; the backend verifies role from the signed token.

## Tests and validation

```bash
npm test
npm run build
```

The included Node test covers prediction scoring. API, database integration, multi-client WebSocket race/replay, moderation timeout and end-to-end browser tests still need to be run against a configured MongoDB instance. Do not interpret a successful frontend build as proof of production readiness.

## Deployment

Deploy the Node server as a continuously running service with persistent MongoDB (Atlas recommended), and the Vite client as static assets. Set `VITE_API_URL` to the backend `/api` base URL and `VITE_SOCKET_URL` to the backend origin at build time. Set `CLIENT_ORIGIN` on the server. Keep server and client on HTTPS in production.

## Current limitations / scale notes

- Simulator is single-process. MongoDB sequence uniqueness protects duplicate sequence inserts, but distributed leader election is not implemented; run exactly one simulator-enabled backend instance until a lease/Redis leader lock is added.
- Socket.IO Redis adapter is not configured; multi-instance fan-out needs Redis Pub/Sub adapter.
- Replay is persisted and ordered, but a production-grade atomic replay-to-live handoff and load test for the stated 50-client/one-second target remain required.
- AI fallback moderation is a conservative keyword check, not equivalent to an LLM safety classifier. Configure Gemini and add provider-specific retry/timeout monitoring for production.
- Current demo match is a simulator, not a live licensed cricket data feed. Player-level statistics are intentionally not fabricated.
- Prediction scoring currently computes over totals from stored delivery records; full transactional/idempotent settlement under multi-process concurrency should be hardened before high-scale deployment.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for component and flow diagrams.
