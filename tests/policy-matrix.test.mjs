import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { can } = require('../src/authz/policy.js');

const campusAdmin = {id:10, role:'CAMPUS_ADMIN', campus_id:1};
const otherCampus = {id:11, role:'CAMPUS_ADMIN', campus_id:2};
const student = {id:20, role:'STUDENT', campus_id:1};
const admin = {id:1, role:'ADMIN', campus_id:1};

test('campus write allowed for same campus admin', () => {
  assert.equal(can(campusAdmin,'campus:write',{campus_id:1}), true);
});
test('campus write denied for other campus admin', () => {
  assert.equal(can(otherCampus,'campus:write',{campus_id:1}), false);
});
test('student cannot campus write', () => {
  assert.equal(can(student,'campus:write',{campus_id:1}), false);
});
test('admin global allowed', () => {
  assert.equal(can(admin,'admin:global',{}), true);
});
test('deny by default', () => {
  assert.equal(can(admin,'nonexistent',{}), false);
});
