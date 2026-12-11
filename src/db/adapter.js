/**
 * DB adapter selection (code-level readiness).
 * - Default: SQLite (works now, local)
 * - Postgres: set DATABASE_URL and install pg; adapter can be switched.
 * This keeps runtime working without external infra.
 */
const path = require('path');
function makeDb() {
  if (process.env.DATABASE_URL && process.env.DB_DRIVER === 'postgres') {
    // Placeholder: real implementation requires `pg` and hosted Postgres.
    // Keeping explicit error to avoid silent wrong DB usage.
    throw new Error('Postgres driver selected but pg runtime adapter not wired in this build. Use SQLite or complete pg integration.');
  }
  return require('./db'); // existing sqlite wrapper
}
module.exports = { makeDb };
