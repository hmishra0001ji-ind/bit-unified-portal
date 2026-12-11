function clampInt(v, def, min, max){ const n=Number.parseInt(v,10); if(!Number.isFinite(n)) return def; return Math.max(min, Math.min(max,n)); }
function paginate(query, {defLimit=20,maxLimit=100}={}){ const limit=clampInt(query.limit,defLimit,1,maxLimit); const offset=Math.max(0, clampInt(query.offset,0,0,10_000_000)); return {limit,offset}; }
function requireFields(obj, fields){ const missing = fields.filter(f => obj[f]===undefined || obj[f]===null || String(obj[f]).trim()===''); return missing; }
function isEmail(v){ return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v||'')); }
function cleanStr(v,max=200){ return String(v ?? '').trim().slice(0,max); }
module.exports = { paginate, requireFields, isEmail, cleanStr, clampInt };
