import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { getDb, initDb } = require('../src/db/db.js');
initDb();
const db = getDb();
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(r=>r.name);
console.log(JSON.stringify({ok:true, tables_count: tables.length, tables}, null, 2));
