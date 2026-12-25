# Krikbuzz Live

A mobile-first real-time cricket match centre. It runs an always-live `demo` match and persists all app data to a local JSON store, so it works immediately without external services or API keys.

## Run locally

```bash
npm install
npm start
```

Open `http://localhost:3000`. The server simulates one legal delivery every three seconds.

Run verification with `npm test`. With the server running, `npm run test:load` opens 50 WebSocket clients and verifies that every client receives the next live delivery.

### Keyboard and responsive UX

The primary navigation remains available on narrow screens as a horizontally scrollable row. A skip link, selected-state filters, focus management for page changes, labeled forms, and inline status announcements support keyboard and assistive-technology use. Scorecards use semantic tables; the illustrative score chart includes equivalent text values. Controls have visible keyboard focus, larger touch targets, and reduced-motion support. Key text/surface contrast pairs and 320px reflow were checked. These are targeted improvements, not a claim of full WCAG conformance; verify with a screen reader on your target browsers.

To enable the protected manual simulator endpoint, deploy with `ADMIN_EMAIL` and `ADMIN_PASSWORD` environment variables. The first boot creates that account with the `admin` role; all public signups remain `fan` accounts.

### Optional real AI provider

The demo uses deterministic, data-only commentary and moderation when no provider is configured. To enable an OpenAI-compatible provider such as Groq or OpenRouter, set `LLM_API_URL`, `LLM_API_KEY`, and optionally `LLM_MODEL`. Commentary is generated asynchronously after each ball is stored and broadcast, so provider latency/failure cannot interrupt the live feed. Moderation always retains a local fail-closed abuse filter.

When an innings ends, the app stores and broadcasts three highlights from its delivery data. A configured AI provider can write the highlights; without one, the app uses deterministic, data-only summaries.

Ask Match uses the same optional provider when configured. The server sends it only a compact, database-derived match context (score, top scorer, players and recent deliveries), rejects answers containing unknown names/numbers, and falls back to a deterministic grounded answer if the provider is unavailable.

### Free durable storage

Set `DATABASE_URL` to a free Supabase or Neon PostgreSQL connection string. The app creates its `krikbuzz_state` table automatically and stores users, matches, balls, predictions, chat and innings summaries as a durable JSONB state document. On startup it restores this state. If `DATABASE_URL` is omitted or Postgres is temporarily unavailable, the normal local `data/store.json` fallback continues to work.

Copy `.env.example` into your deployment environment, never into GitHub with real credentials.

## API contract

- `GET /api/health` returns `{ "status": "ok" }`.
- Sign up/login issue a seven-day Bearer JWT. Public signup is always a `fan`; `admin` is enforced server-side for simulation.
- `GET /api/matches`, ball replay (`GET /api/matches/demo/balls?since=3`), WebSocket replay at `/ws?matchId=demo&since=3`, innings summaries (`GET /api/matches/demo/innings-summaries`), predictions, leaderboard, chat, Ask the match and the admin simulator route are implemented.

For a deployable production version, set `JWT_SECRET`, `DATABASE_URL`, and `REDIS_URL`.

### Multi-instance WebSocket fan-out

Set `REDIS_URL` on both instances to enable Redis Pub/Sub on the `krikbuzz:events` channel (override with `REDIS_CHANNEL` if needed). Run the demo simulator on exactly one instance with `SIMULATOR_ENABLED=true`; set `SIMULATOR_ENABLED=false` on the other to avoid duplicate deliveries. Without `REDIS_URL`, the app keeps its normal single-instance behavior. Redis distributes live WebSocket events, coordinates one-time prediction claims, enforces the rolling chat rate limit across instances, and can synchronize a shared state snapshot. PostgreSQL remains the durable REST state store when `DATABASE_URL` is configured.

## Demo behaviour

The simulator assigns an increasing sequence number and stores each delivery before broadcasting it. Reconnecting clients provide their last sequence number and the hub sends every missed ball in order. Commentary and match answers are generated locally from stored delivery data, ensuring the live path cannot be blocked by an LLM and answers cannot invent stats.

## Design influences

This is original project code, not a clone. The architecture was strengthened after studying the public documentation of the reference repositories supplied with the assignment: raw `ws` fan-out and schema validation patterns (Strikr), delivery-first cricket persistence (Cricket Scoring App), and WebSocket heartbeat, rate-limit and distributed-scale ideas (Sportz and the chat-system references). The current demo implements input validation, socket connection throttling, heartbeat cleanup, Redis Pub/Sub, PostgreSQL persistence and deterministic data-only fallbacks.
