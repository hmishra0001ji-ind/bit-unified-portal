function clampInt(v, def, min, max){ const n=Number.parseInt(v,10); if(!Number.isFinite(n)) return def; return Math.max(min, Math.min(max,n)); }
function paginate(query, {defLimit=20,maxLimit=100}={}){ const limit=clampInt(query.limit,defLimit,1,maxLimit); const offset=Math.max(0, clampInt(query.offset,0,0,10_000_000)); return {limit,offset}; }
function requireFields(obj, fields){ const missing = fields.filter(f => obj[f]===undefined || obj[f]===null || String(obj[f]).trim()===''); return missing; }
function isEmail(v){ return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v||'')); }
function cleanStr(v,max=200){ return String(v ?? '').trim().slice(0,max); }
module.exports = { paginate, requireFields, isEmail, cleanStr, clampInt };


const WEAK_PASSWORDS = new Set(['password','password123','admin','admin123','12345678','qwerty123','bitmesra','welcome123']);
function isStrongPassword(pw='') {
  const p = String(pw||'');
  if (p.length < 8 || p.length > 128) return false;
  if (WEAK_PASSWORDS.has(p.toLowerCase())) return false;
  const hasLower=/[a-z]/.test(p), hasUpper=/[A-Z]/.test(p), hasNum=/\d/.test(p), hasSym=/[^A-Za-z0-9]/.test(p);
  return [hasLower,hasUpper,hasNum,hasSym].filter(Boolean).length >= 3;
}
module.exports = { clampInt, paginate, requireFields, isEmail, cleanStr, isStrongPassword };
