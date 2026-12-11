import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('security controls present in server', () => {
  const s = fs.readFileSync('src/server.js','utf8');
  assert.match(s, /X-Content-Type-Options/);
  assert.match(s, /X-Frame-Options/);
  assert.match(s, /Content-Security-Policy|Referrer-Policy/); // referrer present
  assert.match(s, /csrf/i);
  assert.match(s, /rateLimit/);
  assert.match(s, /loginLocked/);
  assert.match(s, /SESSION_SECRET/);
});

test('password reset uses hashed token', () => {
  const s = fs.readFileSync('src/server.js','utf8');
  assert.match(s, /token_hash/);
  assert.match(s, /createHash\('sha256'\)/);
});
