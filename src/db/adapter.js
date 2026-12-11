/**
 * DB runtime selector.
 * Default: SQLite (current working runtime).
 * Postgres: real adapter available in ./postgres.js when DATABASE_URL is configured.
 */
function getDbRuntime() {
  if (process.env.DATABASE_URL && process.env.DB_DRIVER === 'postgres') {
    return { driver: 'postgres', module: require('./postgres') };
  }
  return { driver: 'sqlite', module: require('./db') };
}
module.exports = { getDbRuntime };
