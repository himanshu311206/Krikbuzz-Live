# Krikbuzz Live — Architecture

## System overview

```mermaid
flowchart LR
  Browser[React + Vite client] -->|REST /api| Express[Express API]
  Browser <-->|Socket.IO /ws| Socket[Socket.IO server]
  Express --> Services[Auth / Match / Prediction / Chat / AI services]
  Socket --> Services
  Services --> Mongo[(MongoDB)]
  Services --> Gemini[Gemini API optional]
```

## Authentication and authorization

```mermaid
sequenceDiagram
  participant F as Frontend
  participant A as Auth API
  participant DB as MongoDB
  F->>A: Signup or login credentials
  A->>DB: Find/create user; bcrypt verify/hash
  A-->>F: JWT + public user
  F->>A: Protected request with Bearer JWT
  A->>A: Verify signature and expiry
  A->>A: Check admin role for simulate endpoint
  A-->>F: Authorized response or 401/403
```

## Simulator and event broadcast

```mermaid
flowchart TD
  Tick[Simulator interval] --> Read[Read persisted match state]
  Read --> Build[Build delivery and next seq]
  Build --> Save[(Persist Ball + Match state)]
  Save --> Broadcast[Broadcast ball to match room]
  Broadcast --> AsyncAI[Generate commentary asynchronously]
  AsyncAI --> Update[(Update ball commentary)]
  Update --> CommentaryEvent[Broadcast commentary update]
```

## Reconnect replay (implemented baseline)

```mermaid
sequenceDiagram
  participant C as Client
  participant S as Socket.IO
  participant DB as MongoDB
  C->>S: Connect matchId + since sequence
  S->>S: Join match room
  S->>DB: Query seq > since sorted ascending
  DB-->>S: Persisted deliveries
  S-->>C: Emit replayed ball events in order
  Note over S,C: Live room events continue after connection
```

The baseline replays persisted events in ascending order. A strict atomic replay-to-live barrier with buffering is a planned hardening item; the implementation should not be represented as having proven zero-gap, zero-interleaving behavior under a concurrent replay race.

## Prediction flow

```mermaid
flowchart TD
  User[Authenticated fan] --> Submit[Submit innings / over / bucket]
  Submit --> Validate[Validate target over is upcoming]
  Validate --> Unique[(Unique user + match + innings + over index)]
  Unique --> Lock[Reject duplicate or late prediction]
  Lock --> Finish[Over completes]
  Finish --> Sum[Sum persisted delivery runs]
  Sum --> Score[Exact 10 / adjacent 3 / otherwise 0]
  Score --> Persist[(Persist prediction and user points)]
  Persist --> Leader[Leaderboard API / event]
```

## AI and factual Q&A

```mermaid
flowchart LR
  Ball[Persisted delivery] --> Async[Async commentary request]
  Async --> Gemini[Gemini, if configured]
  Async --> Fallback[Deterministic factual fallback]
  Gemini --> Save[Persist commentary]
  Fallback --> Save
  Save --> Event[Commentary update event]
  Question[Ask the Match question] --> Facts[Backend query + calculations]
  Facts --> Answer[Answer from verified DB facts or unavailable]
```

## Data model and indexes

- `User`: unique email, role, points, correct prediction count.
- `Match`: unique `matchId`, score state and sequence.
- `Ball`: unique compound index `{matchId, seq}`.
- `Prediction`: unique compound index `{userId, matchId, innings, over}`.
- `ChatMessage`: index `{matchId, createdAt}`.

## Scaling: implemented vs planned

| Capability | Status |
|---|---|
| MongoDB persistence and compound indexes | Implemented |
| Single-process simulator | Implemented |
| Distributed simulator lease / leader election | Planned |
| Socket.IO match rooms | Implemented |
| Redis Socket.IO adapter / Pub/Sub | Planned |
| Ordered persisted replay | Implemented baseline |
| Atomic replay-to-live barrier | Planned hardening |
| AI async isolation and fallback | Implemented baseline |
| Multi-instance idempotent prediction settlement | Needs hardening |
| 50-client one-second load test | Not yet run |

No concurrent-user capacity claim is made without a repeatable load test.
