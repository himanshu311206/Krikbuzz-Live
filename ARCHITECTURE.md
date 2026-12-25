# Architecture

```
Browser ── REST ──> Express API ──> PostgreSQL JSONB (fallback: JSON)
   │                    │
   └─ WebSocket <──── Redis Pub/Sub ──> WebSocket hub <──── 3-second simulator
```

`server.js` owns match state. A delivery is stored first, gets a monotonic per-match `seq`, then is broadcast to every socket subscribed to that match. On connection, the client supplies `since`; stored deliveries after it are emitted before any later simulator tick.

The data store contains users, matches, deliveries, predictions and chat messages. PostgreSQL restores and durably persists the shared state; Redis distributes live events and coordinates prediction/chat limits across instances. Prediction scoring runs exactly when the sixth legal ball of an over is stored. Chat is authenticated, limited to five messages per ten seconds per user, and locally moderated before persistence/broadcast.

At 100,000 fans, the first pressure point is the per-process socket set. The next scale step is a load-balanced WebSocket gateway with sticky routing or an external hub, stateless API instances, and a shared PostgreSQL state/Redis pub-sub design.
