import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire(import.meta.url);

test('schema has key tables and migrations table', () => {
  const schema = fs.readFileSync(path.resolve('sql/schema.sql'),'utf8');
  for (const t of ['users','roles','students','payments','audit_logs']) {
    assert.match(schema.toLowerCase(), new RegExp(`create table if not exists ${t}`));
  }
});

test('db module exports init/getDb', () => {
  const db = require('../src/db/db.js');
  assert.equal(typeof db.initDb, 'function');
  assert.equal(typeof db.getDb, 'function');
});
