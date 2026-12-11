import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { getDb, initDb } = require('../src/db/db.js');
initDb();
const db = getDb();
const required = [
  'users','roles','sessions','campuses','departments','programs','batches','students','faculty',
  'courses','course_offerings','enrollments','attendance','assessments','fee_invoices','payments',
  'admission_applications','exam_sessions','exam_forms','notices','grievances','audit_logs',
  'organizations','workflows','forms','reports','hr_employees','inventory_items','research_projects','alumni','password_resets'
];
const missing = required.filter(t => !db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(t));
const fk = db.prepare('PRAGMA foreign_key_check').all();
const out = { ok: missing.length===0 && fk.length===0, missing, foreign_key_issues: fk.length };
console.log(JSON.stringify(out, null, 2));
if (!out.ok) process.exit(1);
