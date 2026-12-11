import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { can } = require('../src/authz/policy.js');

test('deny by default for unknown action', () => {
  assert.equal(can({id:1,role:'ADMIN'}, 'unknown:action', {}), false);
});
test('global admin can campus read', () => {
  assert.equal(can({id:1,role:'ADMIN',campus_id:1}, 'campus:read', {campus_id:2}), true);
});
test('campus admin cannot read other campus', () => {
  assert.equal(can({id:2,role:'CAMPUS_ADMIN',campus_id:1}, 'campus:read', {campus_id:2}), false);
});
test('student self only', () => {
  assert.equal(can({id:5,role:'STUDENT'}, 'student:self', {user_id:5}), true);
  assert.equal(can({id:5,role:'STUDENT'}, 'student:self', {user_id:6}), false);
});
