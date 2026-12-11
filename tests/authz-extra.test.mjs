import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { can } = require('../src/authz/policy.js');

test('deny by default unknown action', () => {
  assert.equal(can({role:'ADMIN'}, 'nope', {}), false);
});
test('student cannot write campus', () => {
  assert.equal(can({role:'STUDENT',campus_id:1,id:5}, 'campus:write', {campus_id:1}), false);
});
test('campus admin can write own campus', () => {
  assert.equal(can({role:'CAMPUS_ADMIN',campus_id:1,id:2}, 'campus:write', {campus_id:1}), true);
});
test('campus admin cannot write other campus', () => {
  assert.equal(can({role:'CAMPUS_ADMIN',campus_id:2,id:2}, 'campus:write', {campus_id:1}), false);
});
