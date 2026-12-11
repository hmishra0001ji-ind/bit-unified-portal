import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { MemoryStore } = require('../src/lib/store.js');

test('memory store set/get/incr', async () => {
  const s = new MemoryStore();
  await s.set('a', 1, 60);
  assert.equal(await s.get('a'), 1);
  assert.equal(await s.incr('c', 60), 1);
  assert.equal(await s.incr('c', 60), 2);
});
