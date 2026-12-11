const { createClient } = require('redis');

async function makeRedisClient(url = process.env.REDIS_URL) {
  if (!url) return null;
  const client = createClient({ url });
  client.on('error', (e) => console.error('[redis]', e.message));
  await client.connect();
  return client;
}

class RedisStore {
  constructor(client, prefix='bit:') { this.client = client; this.prefix = prefix; }
  key(k){ return this.prefix + k; }
  async get(k){ const v = await this.client.get(this.key(k)); return v ? JSON.parse(v) : null; }
  async set(k,val,ttlSec=60){ const v = JSON.stringify(val); if (ttlSec) await this.client.set(this.key(k), v, { EX: ttlSec }); else await this.client.set(this.key(k), v); }
  async incr(k,ttlSec=60){ const key=this.key(k); const n = await this.client.incr(key); if (n===1 && ttlSec) await this.client.expire(key, ttlSec); return n; }
  async del(k){ await this.client.del(this.key(k)); }
}

module.exports = { makeRedisClient, RedisStore };
