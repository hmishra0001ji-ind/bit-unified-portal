/**
 * Migration runner (SQLite). For Postgres use sql/migrations/*.sql with psql.
 */
const fs = require('fs');
const path = require('path');
const { getDb } = require('./db');

function runSqliteMigrations() {
  const db = getDb();
  db.exec(`CREATE TABLE IF NOT EXISTS _migrations (id TEXT PRIMARY KEY, applied_at TEXT DEFAULT (datetime('now')))`); 
  const dir = path.join(__dirname, '..', '..', 'sql', 'migrations');
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter(f=>f.endsWith('.sql') && !f.includes('rollback')).sort();
  const applied = [];
  for (const f of files) {
    const id = f;
    const seen = db.prepare('SELECT 1 FROM _migrations WHERE id=?').get(id);
    if (seen) continue;
    const sql = fs.readFileSync(path.join(dir,f),'utf8');
    db.exec(sql);
    db.prepare('INSERT INTO _migrations(id) VALUES(?)').run(id);
    applied.push(id);
  }
  return applied;
}
module.exports = { runSqliteMigrations };
