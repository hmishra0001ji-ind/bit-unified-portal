import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { paginate, requireFields, isEmail, cleanStr, isStrongPassword } = require('../src/lib/validate.js');

test('paginate clamps values', () => {
  assert.deepEqual(paginate({limit:'999',offset:'-2'}), {limit:100,offset:0});
  assert.deepEqual(paginate({}), {limit:20,offset:0});
});
test('requireFields finds missing', () => {
  assert.deepEqual(requireFields({a:1,b:''}, ['a','b','c']), ['b','c']);
});
test('email and cleanStr', () => {
  assert.equal(isEmail('a@b.com'), true);
  assert.equal(isEmail('bad'), false);
  assert.equal(cleanStr('  hello  ', 3), 'hel');
});
test('isStrongPassword enforces baseline policy', () => {
  assert.equal(isStrongPassword('weak'), false);
  assert.equal(isStrongPassword('password123'), false);
  assert.equal(isStrongPassword('Strong@123'), true);
});
