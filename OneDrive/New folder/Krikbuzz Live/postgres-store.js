const { Pool } = require('pg');

// A small durable state adapter. JSON remains the local, zero-config fallback;
// with DATABASE_URL set, the exact same users, deliveries, predictions, chat
// and summaries are also persisted in PostgreSQL and restored on the next boot.
function createPostgresStore(connectionString) {
  if (!connectionString) return null;
  const pool = new Pool({ connectionString, ssl: process.env.PGSSL === 'false' ? false : { rejectUnauthorized: false } });
  let writing = Promise.resolve();

  return {
    async init() {
      await pool.query(`CREATE TABLE IF NOT EXISTS krikbuzz_state (
        id SMALLINT PRIMARY KEY CHECK (id = 1),
        payload JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    },
    async load() {
      const result = await pool.query('SELECT payload FROM krikbuzz_state WHERE id = 1');
      return result.rows[0]?.payload || null;
    },
    save(state) {
      // Serialize writes so a slower old write cannot overwrite newer state.
      const snapshot = JSON.parse(JSON.stringify(state));
      writing = writing.then(() => pool.query(
        `INSERT INTO krikbuzz_state (id, payload, updated_at) VALUES (1, $1::jsonb, now())
         ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = now()`,
        [JSON.stringify(snapshot)]
      )).catch(error => console.error('PostgreSQL persistence failed; JSON fallback remains active:', error.message));
      return writing;
    },
    async close() { await writing; await pool.end(); }
  };
}

module.exports = { createPostgresStore };
