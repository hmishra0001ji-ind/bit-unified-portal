import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('server has deny-by-default API gate and explicit public allowlist', () => {
  const s = fs.readFileSync('src/server.js','utf8');
  assert.match(s, /Central deny-by-default gate for API/);
  assert.match(s, /isPublicApi/);
  assert.match(s, /Authentication required/);
  assert.match(s, /pathname === '\/api\/auth\/login'/);
  assert.match(s, /pathname === '\/api\/health'/);
});

test('protected namespaces are role-gated', () => {
  const s = fs.readFileSync('src/server.js','utf8');
  assert.match(s, /isAdminApi && !\['ADMIN','SUPER_ADMIN'/);
  assert.match(s, /isStudentApi && !\['STUDENT','ADMIN','SUPER_ADMIN'\]/);
  assert.match(s, /isFacultyApi && !\['FACULTY','ADMIN','SUPER_ADMIN','DEPT_ADMIN'\]/);
});
