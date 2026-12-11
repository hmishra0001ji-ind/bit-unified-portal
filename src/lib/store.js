class MemoryStore {
  constructor(){ this.map = new Map(); }
  async get(k){ const v=this.map.get(k); if(!v) return null; if(v.exp && v.exp<Date.now()){ this.map.delete(k); return null; } return v.val; }
  async set(k,val,ttlSec=60){ this.map.set(k,{val,exp: ttlSec?Date.now()+ttlSec*1000:null}); }
  async incr(k,ttlSec=60){ const n = Number(await this.get(k) || 0) + 1; await this.set(k,n,ttlSec); return n; }
}
module.exports = { MemoryStore };
