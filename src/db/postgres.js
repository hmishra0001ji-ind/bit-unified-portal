/**
 * PostgreSQL runtime adapter (optional). Uses DATABASE_URL when DB_DRIVER=postgres.
 * Keeps SQLite as default for local/dev/test.
 */
const { Pool } = require('pg');

function makePgPool(connectionString = process.env.DATABASE_URL) {
  const pool = new Pool({
    connectionString,
    max: Number(process.env.PG_POOL_MAX || 10),
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
  });
  return {
    pool,
    async query(text, params=[]) { return pool.query(text, params); },
    async one(text, params=[]) { const r = await pool.query(text, params); return r.rows[0] || null; },
    async many(text, params=[]) { const r = await pool.query(text, params); return r.rows; },
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const res = await fn({
          query: (t,p=[])=>client.query(t,p),
          one: async (t,p=[])=> (await client.query(t,p)).rows[0]||null,
          many: async (t,p=[])=> (await client.query(t,p)).rows,
        });
        await client.query('COMMIT');
        return res;
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      } finally {
        client.release();
      }
    },
    async close(){ await pool.end(); }
  };
}

module.exports = { makePgPool };
