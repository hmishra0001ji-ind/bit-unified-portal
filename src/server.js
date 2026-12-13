const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const url = require('url');
function parseUrl(req){ const u=new URL(req.url, 'http://localhost'); const query=Object.fromEntries(u.searchParams.entries()); return {pathname:u.pathname, query}; }
const { getDb, initDb, hashPassword, verifyPassword } = require('./db/db');

const PORT = process.env.PORT || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const SESSION_SECRET = process.env.SESSION_SECRET || (IS_PROD ? '' : 'bit-unified-dev-secret-change-in-prod');
if (!SESSION_SECRET) { console.error('SESSION_SECRET is required in production'); process.exit(1); }
if (!IS_PROD && !process.env.SESSION_SECRET) console.warn('[WARN] Using default dev SESSION_SECRET. Set SESSION_SECRET in production.');
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

initDb();

// --- Rate limit (in-memory) ---
const loginAttempts = new Map();
const loginFailures = new Map(); // key -> {count, until}
function loginLocked(key){ const v=loginFailures.get(key); if(!v) return null; if(v.until && v.until>Date.now()) return Math.ceil((v.until-Date.now())/1000); if(v.until && v.until<=Date.now()) loginFailures.delete(key); return null; }
function recordLoginFail(key){ const v=loginFailures.get(key)||{count:0,until:0}; v.count++; if(v.count>=8){ v.until=Date.now()+15*60*1000; v.count=0; } loginFailures.set(key,v); }
function clearLoginFail(key){ loginFailures.delete(key); }
function rateLimit(key, limit=10, windowMs=15*60*1000) {
  const now = Date.now();
  const e = loginAttempts.get(key);
  if (!e || now - e.first > windowMs) { loginAttempts.set(key,{count:1,first:now}); return {ok:true}; }
  e.count++; if (e.count > limit) return {ok:false, retryAfterSec: Math.ceil((windowMs-(now-e.first))/1000)};
  return {ok:true};
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  return Object.fromEntries(header.split(';').map(p => p.trim().split('=')).filter(x => x[0]).map(([k,...v]) => [k, decodeURIComponent(v.join('='))]));
}
function send(res, status, data, headers = {}) {
  const isBuffer = Buffer.isBuffer(data);
  const isString = typeof data === 'string';
  const body = isBuffer ? data : (isString ? data : JSON.stringify(data));
  const defaultType = isString ? 'text/plain; charset=utf-8' : (isBuffer ? 'application/octet-stream' : 'application/json; charset=utf-8');
  res.writeHead(status, {
    'Content-Type': headers['Content-Type'] || defaultType,
    'X-Content-Type-Options':'nosniff',
    'X-Frame-Options':'DENY',
    'Referrer-Policy':'no-referrer',
    'Permissions-Policy':'geolocation=(), microphone=(), camera=()',
    'Cross-Origin-Opener-Policy':'same-origin',
    'Cross-Origin-Resource-Policy':'same-origin',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    ...headers
  });
  res.end(body);
}
function json(res, status, obj) { send(res, status, obj); }
async function readBody(req) {
  return new Promise((resolve, reject) => {
    let buf = ''; req.on('data', c => { buf += c; if (buf.length > 1_000_000) reject(new Error('Body too large')); });
    req.on('end', () => { try { resolve(buf ? JSON.parse(buf) : {}); } catch(e){ reject(new Error('Invalid JSON')); } });
  });
}
function plusDays(days){ const d=new Date(); d.setDate(d.getDate()+days); return d.toISOString(); }

function createSession(userId) {
  const db = getDb();
  const sid = crypto.randomBytes(24).toString('hex');
  const csrf = crypto.randomBytes(24).toString('hex');
  db.prepare('INSERT INTO sessions(id,user_id,csrf_token,expires_at) VALUES(?,?,?,?)').run(sid, userId, csrf, plusDays(7));
  return { sid, id: sid, csrf, csrfToken: csrf };
}
function getSession(sid) {
  if(!sid) return null;
  const db = getDb();
  const s = db.prepare('SELECT * FROM sessions WHERE id=?').get(sid);
  if(!s) return null;
  if(s.revoked_at) return null;
  if(new Date(s.expires_at).getTime() < Date.now()) return null;
  return s;
}
function revokeSession(sid) { if(!sid) return; getDb().prepare("UPDATE sessions SET revoked_at=datetime('now') WHERE id=?").run(sid); }

function getAuth(req) {
  const cookies = parseCookies(req);
  // DB-backed session (preferred)
  const session = getSession(cookies.sid);
  if (session) {
    const db = getDb();
    const user = db.prepare(`SELECT u.id,u.email,u.full_name,u.status,u.campus_id,r.name as role FROM users u JOIN roles r ON r.id=u.role_id WHERE u.id=?`).get(session.user_id);
    if (!user || user.status !== 'active') return null;
    return { ...user, sessionId: session.id, csrfToken: session.csrf_token };
  }
  // Legacy signed-token fallback disabled for security hardening (CSRF/session revocation).
  // Use DB-backed session cookie (sid).
  return null;
}
function getUserScopes(userId) {
  const db = getDb();
  return db.prepare(`SELECT urs.*, r.name as role_name FROM user_role_scopes urs JOIN roles r ON r.id=urs.role_id WHERE urs.user_id=? AND urs.active=1`).all(userId);
}
function userHasCampusAccess(user, campusId) {
  if (!user) return false;
  if (['ADMIN','SUPER_ADMIN'].includes(user.role)) return true;
  if (!campusId) return true;
  if (Number(user.campus_id) === Number(campusId)) return true;
  const scopes = getUserScopes(user.id);
  return scopes.some(s => !s.campus_id || Number(s.campus_id) === Number(campusId));
}
function getCampusFilter(req, user){
  const q = parseUrl(req).query || {};
  const requested = asInt(q.campus_id, null);
  if (!user) return requested;
  if (user.role === 'SUPER_ADMIN') return requested;
  return user.campus_id ? Number(user.campus_id) : requested;
}
function requireAuth(req, res, roles = null, opts = {}) {
  const user = getAuth(req);
  if (!user) { json(res, 401, { error: 'Authentication required' }); return null; }
  const scopes = getUserScopes(user.id);
  const effectiveRoles = new Set([user.role, ...scopes.map(s=>s.role_name)]);
  if (roles && !roles.some(r => effectiveRoles.has(r))) { json(res, 403, { error: 'Forbidden: insufficient role' }); return null; }
  const method = (req.method||'GET').toUpperCase();
  if (opts.csrf !== false && ['POST','PUT','PATCH','DELETE'].includes(method)) {
    const header = req.headers['x-csrf-token'];
    if (!user.csrfToken || !header || header !== user.csrfToken) { json(res, 403, { error: 'Invalid CSRF token' }); return null; }
  }
  if (opts.campusId) {
    const cid = asInt(opts.campusId, null);
    if (cid && !userHasCampusAccess(user, cid)) { json(res, 403, { error: 'Forbidden: campus scope' }); return null; }
  }
  user.scopes = scopes;
  user.effectiveRoles = Array.from(effectiveRoles);
  return user;
}
function setSessionCookie(sid) {
  const secure = IS_PROD ? '; Secure' : '';
  return `sid=${encodeURIComponent(sid)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${7*24*3600}${secure}`;
}
function clearSessionCookie() { const secure = IS_PROD ? '; Secure' : ''; return [
  `sid=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure}`,
  `session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure}`
]; }
function audit(userId, action, entity, entityId, details) {
  getDb().prepare('INSERT INTO audit_logs(user_id,action,entity,entity_id,details) VALUES(?,?,?,?,?)').run(userId || null, action, entity, String(entityId ?? ''), details ?? null);
}
function isEmail(v){ return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v||'')); }
function asInt(v, defVal=null){ const n=Number.parseInt(v,10); return Number.isFinite(n)?n:defVal; }
function pageLimit(req, max=100, defVal=20){ const q=parseUrl(req).query; const limit=Math.min(max, Math.max(1, asInt(q.limit,defVal) ?? defVal)); const offset=Math.max(0, asInt(q.offset,0) ?? 0); return {limit,offset}; }


function serveStatic(req, res, pathname) {
  let filePath = pathname === '/' ? '/index.html' : pathname;
  // prevent traversal
  const safe = path.normalize(filePath).replace(/^([\\/])+/, '');
  let full = path.join(PUBLIC_DIR, safe);
  if (!full.startsWith(PUBLIC_DIR)) return json(res, 403, { error: 'Forbidden' });
  if (fs.existsSync(full) && fs.statSync(full).isDirectory()) {
    const idx = path.join(full, 'index.html');
    if (fs.existsSync(idx)) full = idx;
  }
  if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    // SPA-ish fallback for /portal pages
    if (pathname.startsWith('/portal')) full = path.join(PUBLIC_DIR, 'pages', 'portal.html');
    else if (pathname.startsWith('/page/')) {
      const name = path.basename(pathname);
      full = path.join(PUBLIC_DIR, 'pages', name.endsWith('.html') ? name : name + '.html');
    } else return null;
  }
  if (!fs.existsSync(full)) return null;
  const ext = path.extname(full).toLowerCase();
  const types = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'application/javascript; charset=utf-8', '.json':'application/json', '.png':'image/png', '.jpg':'image/jpeg', '.svg':'image/svg+xml', '.ico':'image/x-icon' };
  const data = fs.readFileSync(full);
  send(res, 200, data, { 'Content-Type': types[ext] || 'application/octet-stream' });
  return true;
}

// --- DSA: simple prefix/trie search for courses/departments ---
class TrieNode { constructor(){ this.children=new Map(); this.items=[]; } }
class PrefixIndex {
  constructor(){ this.root=new TrieNode(); }
  insert(key, item){ let n=this.root; const k=key.toLowerCase(); for(const ch of k){ if(!n.children.has(ch)) n.children.set(ch,new TrieNode()); n=n.children.get(ch); if(n.items.length<10) n.items.push(item);} }
  search(prefix, limit=8){ let n=this.root; for(const ch of prefix.toLowerCase()){ if(!n.children.has(ch)) return []; n=n.children.get(ch);} return n.items.slice(0,limit); }
}
let searchIndex = null;
function getSearchIndex() {
  if (searchIndex) return searchIndex;
  try {
    searchIndex = new PrefixIndex();
    const db = getDb();
    for (const r of db.prepare("SELECT code, title as name, 'course' as type FROM courses").all()) { searchIndex.insert(String(r.code||''), r); searchIndex.insert(String(r.name||''), r); }
    for (const r of db.prepare("SELECT code, name, 'department' as type FROM departments").all()) { searchIndex.insert(String(r.code||''), r); searchIndex.insert(String(r.name||''), r); }
    for (const r of db.prepare("SELECT code, name, 'program' as type FROM programs").all()) { searchIndex.insert(String(r.code||''), r); searchIndex.insert(String(r.name||''), r); }
    return searchIndex;
  } catch (e) {
    console.error('Search index build failed, using empty index:', e.message);
    searchIndex = new PrefixIndex();
    return searchIndex;
  }
}

// --- DSA: interval overlap for timetable conflict ---
function hasTimeConflict(offerings, candidate) {
  // candidate: {day_of_week,start_hour,end_hour}
  return offerings.some(o => o.day_of_week === candidate.day_of_week && o.start_hour < candidate.end_hour && candidate.start_hour < o.end_hour);
}

// --- AI automation: local rule-based assistant ---
function aiAnswer(message) {
  const q = (message||'').toLowerCase();
  const rules = [
    { k:['admission','apply','eligibility'], a:'Admissions: Apply online via the BIT Mesra admissions portal. Check program eligibility, important dates, and documents on the Admissions page. For help, contact admissions@bitmesra.ac.in / toll-free 18003457057.' },
    { k:['erp','login','password','uvann','uvan'], a:'ERP: Students log in at the ERP portal using institute email (or registered email). Default flow is managed by ERP Cell. For password/UVAN issues, raise a grievance under category "erp" from the student dashboard.' },
    { k:['fee','payment','invoice','receipt','sb collect'], a:'Fees: Fee invoices are visible in the Student > Fees section. Payments can be recorded and receipts tracked. (Demo uses a safe local payment record flow; real deployment integrates the approved payment gateway.)' },
    { k:['exam','result','grade','marks'], a:'Exams/Results: View assessments and grades under Student > Results. Exam notices are published under Notices > exam. For official grade cards, use ERP/exam section.' },
    { k:['attendance'], a:'Attendance: Faculty mark attendance per course offering. Students can view attendance percentage in Student > Attendance.' },
    { k:['hostel'], a:'Hostel: Hostel allocation and status are shown under Student > Hostel. For allotment requests, contact Student Affairs / hostel office.' },
    { k:['placement','drive','company','internship'], a:'Placements: Open drives are listed in Placement section. Eligible students can apply; placement cell/admin manages drives.' },
    { k:['library','book'], a:'Library: Search books and view issued loans under Library section. Renew/return requests can be raised as grievances.' },
    { k:['contact','phone','email'], a:'Contact: BIT Mesra, Mesra, Ranchi - 835215, Jharkhand. Email: registrar@bitmesra.ac.in. Admissions: admissions@bitmesra.ac.in. Toll-free: 18003457057 / 18003457058.' },
  ];
  let best = { score:0, a:null };
  for (const r of rules) { let s=0; for(const kw of r.k){ if(q.includes(kw)) s+=2; } // small token overlap
    for (const tok of q.split(/[^a-z0-9]+/).filter(Boolean)) if(r.k.some(kw=>kw.includes(tok)||tok.includes(kw))) s+=0.2;
    if(s>best.score) best={score:s,a:r.a}; }
  if (best.score >= 2) return { answer: best.a, confidence: Math.min(0.95, 0.5 + best.score/10), source: 'local-rules' };
  return { answer: "I can help with admissions, ERP login, fees, exams/results, attendance, hostel, placements, library, and contacts. Ask a specific question (e.g., 'How do I check my attendance?').", confidence: 0.35, source: 'fallback' };
}

function safeStr(v, max=500){ return String(v ?? '').trim().slice(0,max); }
function deny(res, status, error, extra={}){ return json(res,status,{error, ...extra}); }
function ensureCampusAccess(res, user, campusId){ if (campusId && !userHasCampusAccess(user,campusId)) { deny(res,403,'Forbidden: campus scope'); return false; } return true; }
function ensureSelfOrRole(res, user, ownerUserId, roles=[]){ if (Number(user.id)===Number(ownerUserId)) return true; if (roles.length && roles.includes(user.role)) return true; deny(res,403,'Forbidden'); return false; }

async function handleApi(req, res, pathname) {
  const db = getDb();
  const method = req.method;
  const ip = req.socket.remoteAddress || 'unknown';
  const requestId = crypto.randomUUID();
  res.setHeader('X-Request-Id', requestId);
  const started = Date.now();
  const rlMax = Number(process.env.RATE_LIMIT_MAX || 240);
  const rl = rateLimit(`api:${ip}`, rlMax, 60*1000);
  console.log(JSON.stringify({level:'info',msg:'api_request',requestId,method,pathname,ip}));
  if (!rl.ok) return json(res, 429, { error: 'Too many requests. Try again later.', retryAfterSec: rl.retryAfterSec, requestId });

  if (pathname === '/api/health' && method === 'GET') {
    return json(res, 200, { ok: true, service: 'bit-unified-portal', ts: new Date().toISOString(), env: process.env.NODE_ENV || 'development' });
  }
  if (pathname === '/api/ready' && method === 'GET') {
    try { db.prepare('SELECT 1 as ok').get(); return json(res,200,{ok:true,db:true,driver:(process.env.DB_DRIVER||'sqlite'),redis:!!process.env.REDIS_URL}); } catch(e) { return json(res,503,{ok:false,db:false,driver:(process.env.DB_DRIVER||'sqlite')}); }
  }
  if (pathname === '/api/system' && method === 'GET') {
    return json(res,200,{ok:true,service:'bit-unified-portal',env:process.env.NODE_ENV||'development',db_driver:process.env.DB_DRIVER||'sqlite',redis_configured:!!process.env.REDIS_URL,features:{documents:true,payments:true,authz_gate:true,csrf:true,rate_limit:true,audit:true},time:new Date().toISOString()});
  }
  if (pathname === '/api/live' && method === 'GET') {
    return json(res,200,{ok:true,live:true});
  }
  if (pathname === '/api/metrics' && method === 'GET') {
    const users = db.prepare('SELECT COUNT(*) c FROM users').get().c;
    const sessions = db.prepare("SELECT COUNT(*) c FROM sessions WHERE revoked_at IS NULL").get().c;
    const audits = db.prepare('SELECT COUNT(*) c FROM audit_logs').get().c;
    const body = `bit_up 1\nbit_uptime_seconds ${Math.floor(process.uptime())}\nbit_users_total ${users}\nbit_sessions_active ${sessions}\nbit_audit_logs_total ${audits}\n`;
    if (String(parseUrl(req).query.format||'') === 'prom') return send(res,200,body,{'Content-Type':'text/plain; version=0.0.4; charset=utf-8'});
    return json(res,200,{ok:true,uptime_sec:Math.floor(process.uptime()),users,sessions,audits,env:process.env.NODE_ENV||'development'});
  }

  // Central deny-by-default gate for API
  const isPublicApi = (
    pathname === '/api/health' || pathname === '/api/ready' || pathname === '/api/live' ||
    pathname === '/api/metrics' || pathname === '/api/auth/login' || pathname === '/api/auth/logout' || pathname === '/api/auth/me' || pathname === '/api/ai/chat' ||
    pathname.startsWith('/api/public/') || pathname === '/api/placements/drives' ||
    pathname === '/api/auth/password-reset/request' || pathname === '/api/auth/password-reset/confirm'
  );
  const isAdminApi = pathname.startsWith('/api/admin');
  const isStudentApi = pathname.startsWith('/api/student');
  const isFacultyApi = pathname.startsWith('/api/faculty');
  if (pathname.startsWith('/api/') && !isPublicApi) {
    const gateUser = getAuth(req);
    if (!gateUser) return json(res,401,{error:'Authentication required', requestId});
    if (isAdminApi && !['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','ACADEMIC_ADMIN','EXAM_ADMIN','ADMISSION_ADMIN','ACCOUNTS_ADMIN','DEPT_ADMIN'].includes(gateUser.role)) return json(res,403,{error:'Forbidden',requestId});
    if (isStudentApi && !['STUDENT','ADMIN','SUPER_ADMIN'].includes(gateUser.role)) return json(res,403,{error:'Forbidden',requestId});
    if (isFacultyApi && !['FACULTY','ADMIN','SUPER_ADMIN','DEPT_ADMIN'].includes(gateUser.role)) return json(res,403,{error:'Forbidden',requestId});
    // other /api/* endpoints (finance/exams/placements/apply/etc.) require auth (handled above) and route-level checks below
  }
  // AUTH
  if (pathname === '/api/auth/sessions/revoke-all' && method === 'POST') {
    const user = requireAuth(req,res); if(!user) return;
    db.prepare("UPDATE sessions SET revoked_at=datetime('now') WHERE user_id=? AND revoked_at IS NULL").run(user.id);
    audit(user.id,'REVOKE_ALL_SESSIONS','user',user.id,null);
    return json(res,200,{ok:true});
  }
  // --- DOCUMENTS (local upload; prod can switch to object storage) ---
  if (pathname === '/api/documents/upload' && method === 'POST') {
    const user = requireAuth(req,res); if(!user) return;
    const { title, filename, mime_type, data_base64 } = await readBody(req);
    const name = safeStr(filename || 'document.bin', 120).replace(/[^a-zA-Z0-9._-]/g,'_');
    const mime = safeStr(mime_type || 'application/octet-stream', 80).toLowerCase();
    const allowed = new Set(['application/pdf','image/png','image/jpeg','image/jpg','text/plain','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','text/csv']);
    const ext = (name.split('.').pop()||'').toLowerCase();
    const allowedExt = new Set(['pdf','png','jpg','jpeg','txt','csv','xls','xlsx']);
    if(!allowed.has(mime) || !allowedExt.has(ext)) return json(res,400,{error:'File type not allowed'});
    const b64 = String(data_base64||'');
    if(!b64) return json(res,400,{error:'data_base64 required'});
    const buf = Buffer.from(b64, 'base64');
    if(!buf.length) return json(res,400,{error:'Empty file'});
    if(buf.length > 5*1024*1024) return json(res,400,{error:'Max file size 5MB'});
    const dir = path.join(ROOT, 'uploads');
    fs.mkdirSync(dir, {recursive:true});
    const key = Date.now() + '-' + Math.random().toString(36).slice(2,8) + '-' + name;
    fs.writeFileSync(path.join(dir,key), buf);
    const info = db.prepare('INSERT INTO documents(owner_user_id,title,storage_key,mime_type,size_bytes) VALUES(?,?,?,?,?)').run(user.id, safeStr(title||name,200), key, mime, buf.length);
    audit(user.id,'UPLOAD_DOCUMENT','document',info.lastInsertRowid,name);
    return json(res,201,{ok:true,id:info.lastInsertRowid,storage_key:key});
  }
  if (pathname === '/api/documents' && method === 'GET') {
    const user = requireAuth(req,res); if(!user) return;
    const isAdmin = ['ADMIN','SUPER_ADMIN','ADMISSIONS_OFFICER'].includes(user.role);
    const rows = isAdmin
      ? db.prepare('SELECT d.id,d.title,d.mime_type,d.size_bytes,d.created_at,d.owner_user_id,u.name as owner_name FROM documents d LEFT JOIN users u ON u.id=d.owner_user_id ORDER BY d.id DESC LIMIT 200').all()
      : db.prepare('SELECT id,title,mime_type,size_bytes,created_at FROM documents WHERE owner_user_id=? ORDER BY id DESC LIMIT 200').all(user.id);
    return json(res,200,{documents:rows});
  }
  const docFile = pathname.match(/^\/api\/documents\/file\/(\d+)$/);
  if (docFile && method === 'GET') {
    const user = requireAuth(req,res); if(!user) return;
    const id = asInt(docFile[1]);
    const doc = db.prepare('SELECT * FROM documents WHERE id=?').get(id);
    if(!doc) return json(res,404,{error:'Not found'});
    const isAdmin = ['ADMIN','SUPER_ADMIN','ADMISSIONS_OFFICER'].includes(user.role);
    if(!isAdmin && doc.owner_user_id !== user.id) return json(res,403,{error:'Forbidden'});
    const file = path.join(ROOT,'uploads', path.basename(doc.storage_key||''));
    if(!file.startsWith(path.join(ROOT,'uploads')) || !fs.existsSync(file)) return json(res,404,{error:'File missing'});
    const data = fs.readFileSync(file);
    res.writeHead(200, {'Content-Type': doc.mime_type||'application/octet-stream', 'Content-Length': data.length, 'Content-Disposition': 'inline; filename="'+path.basename(doc.storage_key)+'"' , 'X-Content-Type-Options':'nosniff'});
    return res.end(data);
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    // clear any existing session to prevent stale profile/session mixing
    const oldCookies = parseCookies(req);
    if (oldCookies.sid) { try { revokeSession(oldCookies.sid); } catch {} }
    if (oldCookies.session) { sessions.delete(oldCookies.session); }
    const ip = req.socket.remoteAddress || 'unknown';
    const rl = rateLimit(`login:${ip}`, 20, 15*60*1000);
    if (!rl.ok) return json(res, 429, { error: 'Too many login attempts. Try again later.', retryAfterSec: rl.retryAfterSec });
    const { email, password } = await readBody(req);
    if (!email || !password) return json(res, 400, { error: 'Email and password required' });
    const emailNorm = String(email).toLowerCase().trim();
    const lockKey = `login:${ip}:${emailNorm}`;
    const locked = loginLocked(lockKey);
    if (locked) return json(res, 429, { error: 'Account temporarily locked. Try later.', retryAfterSec: locked });
    const user = db.prepare(`SELECT u.*, r.name as role FROM users u JOIN roles r ON r.id=u.role_id WHERE email=?`).get(emailNorm);
    if (!user || !verifyPassword(String(password), user.password_hash)) {
      recordLoginFail(lockKey);
      audit(user?.id, 'LOGIN_FAIL', 'user', emailNorm, 'Invalid credentials');
      return json(res, 401, { error: 'Invalid credentials' });
    }
    clearLoginFail(lockKey);
    if (user.status !== 'active') return json(res, 403, { error: 'Account inactive' });
    const sess = createSession(user.id);
    const sidVal = String(sess.sid || sess.id || '');
    const csrfVal = String(sess.csrf || sess.csrfToken || '');
    // legacy fallback token
    const legacyData = Buffer.from(JSON.stringify({uid:user.id,iat:Date.now(),csrf:csrfVal||'legacy'})).toString('base64url');
    const legacy = legacyData + '.' + crypto.createHmac('sha256', SESSION_SECRET).update(legacyData).digest('hex');
    const secure = IS_PROD ? '; Secure' : '';
    const cookies = [
      `session=${encodeURIComponent(legacy)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${7*24*3600}${secure}`,
      sidVal ? setSessionCookie(sidVal) : null,
    ].filter(Boolean);
    audit(user.id, 'LOGIN', 'user', user.id, 'Login success');
    res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8', 'X-Content-Type-Options':'nosniff', 'Set-Cookie': cookies });
    res.end(JSON.stringify({ ok: true, user: { id:user.id, email:user.email, full_name:user.full_name, role:user.role, campus_id:user.campus_id||null }, csrfToken: csrfVal || 'legacy' }));
    return;
  }
  if (pathname === '/api/auth/change-password' && method === 'POST') {
    const user = requireAuth(req, res); if (!user) return;
    const { current_password, new_password } = await readBody(req);
    if (!current_password || !new_password) return json(res,400,{error:'current_password and new_password required'});
    if (String(new_password).length < 8) return json(res,400,{error:'Password must be at least 8 characters'});
    const row = db.prepare('SELECT password_hash FROM users WHERE id=?').get(user.id);
    if (!row || !verifyPassword(String(current_password), row.password_hash)) return json(res,400,{error:'Current password incorrect'});
    db.prepare('UPDATE users SET password_hash=?, must_reset_password=0 WHERE id=?').run(hashPassword(String(new_password)), user.id);
    audit(user.id,'CHANGE_PASSWORD','user',user.id,null);
    return json(res,200,{ok:true});
  }
  // Password reset (mock/dev framework - no email provider required)
  if (pathname === '/api/auth/password-reset/request' && method === 'POST') {
    const { email } = await readBody(req);
    const emailNorm = String(email||'').toLowerCase().trim();
    const user = emailNorm ? db.prepare('SELECT id,email FROM users WHERE email=?').get(emailNorm) : null;
    if (user) {
      const token = crypto.randomBytes(24).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      db.prepare("CREATE TABLE IF NOT EXISTS password_resets (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, token_hash TEXT, expires_at TEXT, used_at TEXT, created_at TEXT DEFAULT (datetime('now')))").run();
      db.prepare('INSERT INTO password_resets(user_id,token_hash,expires_at) VALUES(?,?,?)').run(user.id, tokenHash, new Date(Date.now()+30*60*1000).toISOString());
      audit(user.id,'PASSWORD_RESET_REQUEST','user',user.id,null);
      // In production, send token via email provider. Here we return ok (and token only in dev).
      return json(res,200,{ok:true, message:'If the account exists, a reset token was created.', dev_token: (process.env.NODE_ENV==='production'?undefined:token)});
    }
    return json(res,200,{ok:true, message:'If the account exists, a reset token was created.'});
  }
  if (pathname === '/api/auth/password-reset/confirm' && method === 'POST') {
    const { email, token, new_password } = await readBody(req);
    if(!email||!token||!new_password) return json(res,400,{error:'email, token, new_password required'});
    if (String(new_password).length < 8) return json(res,400,{error:'Password must be at least 8 characters'});
    db.prepare("CREATE TABLE IF NOT EXISTS password_resets (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, token_hash TEXT, expires_at TEXT, used_at TEXT, created_at TEXT DEFAULT (datetime('now')))").run();
    const tokenHash = crypto.createHash('sha256').update(String(token)).digest('hex');
    const row = db.prepare(`SELECT pr.*, u.email FROM password_resets pr JOIN users u ON u.id=pr.user_id WHERE u.email=? AND pr.token_hash=? AND pr.used_at IS NULL ORDER BY pr.id DESC LIMIT 1`).get(String(email).toLowerCase().trim(), tokenHash);
    if (!row) return json(res,400,{error:'Invalid or expired token'});
    if (new Date(row.expires_at).getTime() < Date.now()) return json(res,400,{error:'Invalid or expired token'});
    db.prepare('UPDATE users SET password_hash=?, must_reset_password=0 WHERE id=?').run(hashPassword(String(new_password)), row.user_id);
    db.prepare("UPDATE password_resets SET used_at=datetime('now') WHERE id=?").run(row.id);
    audit(row.user_id,'PASSWORD_RESET_CONFIRM','user',row.user_id,null);
    return json(res,200,{ok:true});
  }
  if (pathname === '/api/auth/logout' && method === 'POST') {
    const user = getAuth(req);
    const cookies = parseCookies(req);
    if (cookies.session) sessions.delete(cookies.session);
    if (user) { revokeSession(user.sessionId); audit(user.id, 'LOGOUT', 'user', user.id, 'Logout'); }
    return send(res, 200, JSON.stringify({ ok: true }), { 'Set-Cookie': clearSessionCookie() });
  }
  if (pathname === '/api/auth/me' && method === 'GET') {
    const user = getAuth(req);
    const campus = user && user.campus_id ? db.prepare('SELECT id,code,name FROM campuses WHERE id=?').get(user.campus_id) : null;
    return json(res, 200, { user: user ? { id:user.id,email:user.email,full_name:user.full_name,role:user.role,campus_id:user.campus_id||null,campus,csrfToken:user.csrfToken } : null });
  }

  // PUBLIC
  if (pathname === '/api/public/notices' && method === 'GET') {
    const q = parseUrl(req).query;
    const cat = q.category;
    const rows = cat ? db.prepare('SELECT id,title,body,category,priority,published_at FROM notices WHERE category=? ORDER BY published_at DESC LIMIT 50').all(cat)
                     : db.prepare('SELECT id,title,body,category,priority,published_at FROM notices ORDER BY published_at DESC LIMIT 50').all();
    return json(res, 200, { notices: rows });
  }
  if (pathname === '/api/public/departments' && method === 'GET') {
    return json(res, 200, { departments: db.prepare('SELECT d.*, (SELECT COUNT(*) FROM programs p WHERE p.department_id=d.id) as program_count, (SELECT COUNT(*) FROM courses c WHERE c.department_id=d.id) as course_count FROM departments d ORDER BY name').all() });
  }
  if (pathname === '/api/public/programs' && method === 'GET') {
    return json(res, 200, { programs: db.prepare('SELECT p.*, d.name as department_name FROM programs p JOIN departments d ON d.id=p.department_id ORDER BY p.name').all() });
  }
  if (pathname === '/api/public/search' && method === 'GET') {
    const q = (parseUrl(req).query.q || '').trim();
    if (!q) return json(res, 200, { results: [] });
    // DSA: prefix search via trie, with SQL LIKE fallback for robustness
    let results = getSearchIndex().search(q, 10);
    let strategy = 'trie-prefix';
    if (!results.length) {
      const like = `%${q.toLowerCase()}%`;
      results = [
        ...db.prepare("SELECT code,title as name,'course' as type FROM courses WHERE lower(code) LIKE ? OR lower(title) LIKE ? LIMIT 5").all(like, like),
        ...db.prepare("SELECT code,name,'department' as type FROM departments WHERE lower(code) LIKE ? OR lower(name) LIKE ? LIMIT 3").all(like, like),
        ...db.prepare("SELECT code,name,'program' as type FROM programs WHERE lower(code) LIKE ? OR lower(name) LIKE ? LIMIT 3").all(like, like),
      ].slice(0, 10);
      strategy = 'sql-like-fallback';
    }
    return json(res, 200, { results, strategy });
  }
  if (pathname === '/api/public/stats' && method === 'GET') {
    const stats = {
      students: db.prepare('SELECT COUNT(*) c FROM students').get().c,
      faculty: db.prepare('SELECT COUNT(*) c FROM faculty').get().c,
      departments: db.prepare('SELECT COUNT(*) c FROM departments').get().c,
      courses: db.prepare('SELECT COUNT(*) c FROM courses').get().c,
      notices: db.prepare('SELECT COUNT(*) c FROM notices').get().c,
      openDrives: db.prepare("SELECT COUNT(*) c FROM placement_drives WHERE status='open'").get().c,
    };
    return json(res, 200, { stats });
  }

  // AI
  if (pathname === '/api/ai/chat' && method === 'POST') {
    const { message } = await readBody(req);
    if (!message || String(message).trim().length < 2) return json(res, 400, { error: 'Message required' });
    const result = aiAnswer(String(message).slice(0, 500));
    return json(res, 200, result);
  }

  // STUDENT
  if (pathname === '/api/student/me' && method === 'GET') {
    const user = requireAuth(req, res, ['STUDENT']); if (!user) return;
    const row = db.prepare(`SELECT s.*, p.name as program_name, p.code as program_code, d.name as department_name
      FROM students s JOIN programs p ON p.id=s.program_id JOIN departments d ON d.id=p.department_id WHERE s.user_id=?`).get(user.id);
    return json(res, 200, { profile: row, user });
  }
  if (pathname === '/api/student/enrollments' && method === 'GET') {
    const user = requireAuth(req, res, ['STUDENT']); if (!user) return;
    const stu = db.prepare('SELECT id,campus_id FROM students WHERE user_id=?').get(user.id);
    const rows = db.prepare(`SELECT e.id,e.status,o.term,o.section,o.room,o.day_of_week,o.start_hour,o.end_hour,c.code,c.title,c.credits,f.emp_code,u.full_name as faculty_name
      FROM enrollments e JOIN course_offerings o ON o.id=e.offering_id JOIN courses c ON c.id=o.course_id
      LEFT JOIN faculty f ON f.id=o.faculty_id LEFT JOIN users u ON u.id=f.user_id WHERE e.student_id=? ORDER BY c.code`).all(stu.id);
    return json(res, 200, { enrollments: rows });
  }
  if (pathname === '/api/student/attendance' && method === 'GET') {
    const user = requireAuth(req, res, ['STUDENT']); if (!user) return;
    const stu = db.prepare('SELECT id,campus_id FROM students WHERE user_id=?').get(user.id);
    const rows = db.prepare(`SELECT c.code,c.title,
      COUNT(a.id) as total_classes,
      SUM(CASE WHEN a.status='present' THEN 1 ELSE 0 END) as present,
      SUM(CASE WHEN a.status='absent' THEN 1 ELSE 0 END) as absent,
      SUM(CASE WHEN a.status='late' THEN 1 ELSE 0 END) as late
      FROM enrollments e JOIN course_offerings o ON o.id=e.offering_id JOIN courses c ON c.id=o.course_id
      LEFT JOIN attendance a ON a.enrollment_id=e.id WHERE e.student_id=? GROUP BY e.id`).all(stu.id);
    rows.forEach(r => { r.percentage = r.total_classes ? Math.round((r.present + r.late*0.5) / r.total_classes * 100) : 0; });
    return json(res, 200, { attendance: rows });
  }
  if (pathname === '/api/student/results' && method === 'GET') {
    const user = requireAuth(req, res, ['STUDENT']); if (!user) return;
    const stu = db.prepare('SELECT id,campus_id FROM students WHERE user_id=?').get(user.id);
    const rows = db.prepare(`SELECT c.code,c.title,ass.component,ass.marks_obtained,ass.max_marks,ass.grade,ass.updated_at
      FROM assessments ass JOIN enrollments e ON e.id=ass.enrollment_id JOIN course_offerings o ON o.id=e.offering_id
      JOIN courses c ON c.id=o.course_id WHERE e.student_id=? ORDER BY c.code, ass.component`).all(stu.id);
    return json(res, 200, { results: rows });
  }
  if (pathname === '/api/student/fees' && method === 'GET') {
    const user = requireAuth(req, res, ['STUDENT']); if (!user) return;
    const stu = db.prepare('SELECT id,campus_id FROM students WHERE user_id=?').get(user.id);
    const invoices = db.prepare('SELECT * FROM fee_invoices WHERE student_id=? ORDER BY created_at DESC').all(stu.id);
    const payments = db.prepare(`SELECT p.*, i.term FROM payments p JOIN fee_invoices i ON i.id=p.invoice_id WHERE i.student_id=? ORDER BY p.paid_at DESC`).all(stu.id);
    return json(res, 200, { invoices, payments });
  }
  if (pathname === '/api/student/payments/initiate' && method === 'POST') {
    const user = requireAuth(req, res, ['STUDENT']); if (!user) return;
    const stu = db.prepare('SELECT id,campus_id FROM students WHERE user_id=?').get(user.id);
    if(!stu) return json(res,404,{error:'Student profile not found'});
    const { invoice_id, method } = await readBody(req);
    const inv = db.prepare('SELECT * FROM fee_invoices WHERE id=? AND student_id=?').get(asInt(invoice_id), stu.id);
    if(!inv) return json(res,404,{error:'Invoice not found'});
    const due = Number(inv.amount_due||0) - Number(inv.amount_paid||0);
    if (due <= 0) return json(res,400,{error:'Invoice already paid'});
    // mock gateway order + immediate confirmation (safe demo; real gateway via adapter/webhook in prod)
    const txn = 'TXN-' + Date.now() + '-' + Math.random().toString(36).slice(2,8).toUpperCase();
    const payMethod = safeStr(method || 'mock-gateway', 40);
    try {
      const info = db.prepare('INSERT INTO payments(invoice_id,amount,method,txn_ref,status,paid_at) VALUES(?,?,?,?,?,datetime(\'now\'))').run(inv.id, due, payMethod, txn, 'success');
      db.prepare('UPDATE fee_invoices SET amount_paid = amount_paid + ?, status = CASE WHEN amount_paid + ? >= amount_due THEN \'paid\' ELSE \'partial\' END WHERE id=?').run(due, due, inv.id);
      audit(user.id,'PAYMENT','fee_invoice',inv.id,txn);
      return json(res,201,{ok:true,payment_id:info.lastInsertRowid,txn_ref:txn,amount:due,status:'success',receipt:{invoice_no:inv.invoice_no,amount:due,txn_ref:txn}});
    } catch(e) {
      if (String(e.message||'').includes('UNIQUE')) return json(res,409,{error:'Duplicate transaction'});
      return json(res,500,{error:'Payment failed'});
    }
  }
  if (pathname === '/api/student/grievances' && method === 'GET') {
    const user = requireAuth(req, res, ['STUDENT']); if (!user) return;
    const rows = db.prepare('SELECT * FROM grievances WHERE user_id=? ORDER BY created_at DESC').all(user.id);
    return json(res, 200, { grievances: rows });
  }
  if (pathname === '/api/student/grievances' && method === 'POST') {
    const user = requireAuth(req, res, ['STUDENT']); if (!user) return;
    const { subject, description, category } = await readBody(req);
    if (!subject || !description) return json(res, 400, { error: 'Subject and description required' });
    const info = db.prepare('INSERT INTO grievances(user_id,subject,description,category,status,priority) VALUES(?,?,?,?,?,?)')
      .run(user.id, String(subject).slice(0,120), String(description).slice(0,1000), String(category||'general').slice(0,30), 'open', 2);
    audit(user.id, 'CREATE', 'grievance', info.lastInsertRowid, subject);
    return json(res, 201, { ok: true, id: info.lastInsertRowid });
  }

  // FACULTY
  if (pathname === '/api/faculty/offerings' && method === 'GET') {
    const user = requireAuth(req, res, ['FACULTY']); if (!user) return;
    const fac = db.prepare('SELECT id FROM faculty WHERE user_id=?').get(user.id);
    const rows = db.prepare(`SELECT o.*, c.code,c.title,c.credits, (SELECT COUNT(*) FROM enrollments e WHERE e.offering_id=o.id AND e.status='enrolled') as enrolled_count
      FROM course_offerings o JOIN courses c ON c.id=o.course_id WHERE o.faculty_id=? ORDER BY o.term DESC,c.code`).all(fac.id);
    return json(res, 200, { offerings: rows });
  }
  if (pathname.match(/^\/api\/faculty\/offering\/\d+\/students$/) && method === 'GET') {
    const user = requireAuth(req, res, ['FACULTY']); if (!user) return;
    const offeringId = Number(pathname.split('/')[4]);
    const fac = db.prepare('SELECT id FROM faculty WHERE user_id=?').get(user.id);
    const off = db.prepare('SELECT * FROM course_offerings WHERE id=? AND faculty_id=?').get(offeringId, fac.id);
    if (!off) return json(res, 404, { error: 'Offering not found or not owned by you' });
    const rows = db.prepare(`SELECT e.id as enrollment_id,s.roll_no,u.full_name,s.semester
      FROM enrollments e JOIN students s ON s.id=e.student_id JOIN users u ON u.id=s.user_id WHERE e.offering_id=? AND e.status='enrolled' ORDER BY s.roll_no`).all(offeringId);
    return json(res, 200, { students: rows, offering: off });
  }
  if (pathname === '/api/faculty/attendance' && method === 'POST') {
    const user = requireAuth(req, res, ['FACULTY']); if (!user) return;
    const { enrollment_id, att_date, status } = await readBody(req);
    if (!enrollment_id || !att_date || !['present','absent','late'].includes(status)) return json(res, 400, { error: 'enrollment_id, att_date, status required' });
    const fac = db.prepare('SELECT id FROM faculty WHERE user_id=?').get(user.id);
    const own = db.prepare(`SELECT e.id, e.offering_id FROM enrollments e JOIN course_offerings o ON o.id=e.offering_id WHERE e.id=? AND o.faculty_id=?`).get(enrollment_id, fac.id);
    if (!own) return json(res, 403, { error: 'Not your offering/enrollment (IDOR blocked)' });
    const lock = db.prepare('SELECT id FROM attendance_locks WHERE offering_id=? AND att_date=?').get(own.offering_id, String(att_date));
    if (lock) return json(res, 409, { error: 'Attendance is locked for this date' });
    db.prepare(`INSERT INTO attendance(enrollment_id,att_date,status,marked_by) VALUES(?,?,?,?)
      ON CONFLICT(enrollment_id,att_date) DO UPDATE SET status=excluded.status, marked_by=excluded.marked_by`).run(enrollment_id, att_date, status, user.id);
    audit(user.id, 'UPSERT', 'attendance', enrollment_id, `${att_date}:${status}`);
    return json(res, 200, { ok: true });
  }
  if (pathname === '/api/faculty/assessment' && method === 'POST') {
    const user = requireAuth(req, res, ['FACULTY']); if (!user) return;
    const { enrollment_id, component, marks_obtained, max_marks, grade } = await readBody(req);
    if (!enrollment_id || !component || max_marks == null || marks_obtained == null) return json(res, 400, { error: 'Missing fields' });
    if (Number(marks_obtained) < 0 || Number(marks_obtained) > Number(max_marks)) return json(res, 400, { error: 'Marks out of range' });
    const fac = db.prepare('SELECT id FROM faculty WHERE user_id=?').get(user.id);
    const own = db.prepare(`SELECT e.id, e.offering_id FROM enrollments e JOIN course_offerings o ON o.id=e.offering_id WHERE e.id=? AND o.faculty_id=?`).get(enrollment_id, fac.id);
    if (!own) return json(res, 403, { error: 'Not your offering/enrollment (IDOR blocked)' });
    const alock = db.prepare('SELECT id FROM assessment_locks WHERE offering_id=? AND component=?').get(own.offering_id, String(component).slice(0,30).toLowerCase());
    if (alock) return json(res, 409, { error: 'Assessment component is locked' });
    db.prepare('INSERT INTO assessments(enrollment_id,component,marks_obtained,max_marks,grade) VALUES(?,?,?,?,?)')
      .run(enrollment_id, String(component).slice(0,30), Number(marks_obtained), Number(max_marks), grade ? String(grade).slice(0,5) : null);
    audit(user.id, 'CREATE', 'assessment', enrollment_id, `${component}:${marks_obtained}/${max_marks}`);
    return json(res, 201, { ok: true });
  }

  // ADMIN
  if (pathname === '/api/admin/summary' && method === 'GET') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN']); if (!user) return;
    const q=parseUrl(req).query;
    const campusId = asInt(q.campus_id, null);
    const scopeCampus = (['ADMIN','SUPER_ADMIN'].includes(user.role)) ? campusId : (user.campus_id || campusId);
    if (scopeCampus && !userHasCampusAccess(user, scopeCampus)) return json(res,403,{error:'Forbidden: campus scope'});
    const whereU = scopeCampus ? 'WHERE campus_id=?' : '';
    const whereS = scopeCampus ? 'WHERE campus_id=?' : '';
    const whereF = scopeCampus ? 'WHERE campus_id=?' : '';
    const whereG = scopeCampus ? "AND campus_id=?" : "";
    const whereN = scopeCampus ? "WHERE campus_id=?" : "";
    const whereFee = scopeCampus ? "AND campus_id=?" : "";
    const summary = {
      users: (scopeCampus ? db.prepare(`SELECT COUNT(*) c FROM users ${whereU}`).get(scopeCampus) : db.prepare('SELECT COUNT(*) c FROM users').get()).c,
      students: (scopeCampus ? db.prepare(`SELECT COUNT(*) c FROM students ${whereS}`).get(scopeCampus) : db.prepare('SELECT COUNT(*) c FROM students').get()).c,
      faculty: (scopeCampus ? db.prepare(`SELECT COUNT(*) c FROM faculty ${whereF}`).get(scopeCampus) : db.prepare('SELECT COUNT(*) c FROM faculty').get()).c,
      openGrievances: (scopeCampus ? db.prepare(`SELECT COUNT(*) c FROM grievances WHERE status IN ('open','in_progress') ${whereG}`).get(scopeCampus) : db.prepare("SELECT COUNT(*) c FROM grievances WHERE status IN ('open','in_progress')").get()).c,
      feesDue: (scopeCampus ? db.prepare(`SELECT COALESCE(SUM(amount_due-amount_paid),0) s FROM fee_invoices WHERE status!='paid' ${whereFee}`).get(scopeCampus) : db.prepare("SELECT COALESCE(SUM(amount_due-amount_paid),0) s FROM fee_invoices WHERE status!='paid'").get()).s,
      notices: (scopeCampus ? db.prepare(`SELECT COUNT(*) c FROM notices ${whereN}`).get(scopeCampus) : db.prepare('SELECT COUNT(*) c FROM notices').get()).c,
      campus_id: scopeCampus || null,
    };
    const recentAudit = (user.role === 'SUPER_ADMIN')
      ? db.prepare(`SELECT a.*, u.email FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.created_at DESC LIMIT 10`).all()
      : db.prepare(`SELECT a.*, u.email FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id WHERE u.campus_id=? OR a.user_id=? ORDER BY a.created_at DESC LIMIT 10`).all(user.campus_id||-1, user.id);
    return json(res, 200, { summary, recentAudit });
  }
  if (pathname === '/api/admin/users' && method === 'GET') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN']); if (!user) return;
    const q=parseUrl(req).query;
    const campusId = asInt(q.campus_id, null);
    const scopeCampus = (['ADMIN','SUPER_ADMIN'].includes(user.role)) ? campusId : (user.campus_id || campusId);
    if (scopeCampus && !userHasCampusAccess(user, scopeCampus)) return json(res,403,{error:'Forbidden: campus scope'});
    const rows = scopeCampus
      ? db.prepare(`SELECT u.id,u.email,u.full_name,u.status,u.created_at,u.campus_id,r.name as role FROM users u JOIN roles r ON r.id=u.role_id WHERE u.campus_id=? ORDER BY u.id`).all(scopeCampus)
      : db.prepare(`SELECT u.id,u.email,u.full_name,u.status,u.created_at,u.campus_id,r.name as role FROM users u JOIN roles r ON r.id=u.role_id ORDER BY u.id`).all();
    return json(res, 200, { users: rows });
  }
  if (pathname === '/api/admin/grievances' && method === 'GET') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN']); if (!user) return;
    // DSA: priority queue ordering (priority ASC, created_at ASC)
    const scopeCampus = (user.role === 'SUPER_ADMIN') ? null : (user.campus_id || null);
    const rows = scopeCampus
      ? db.prepare(`SELECT g.*, u.full_name, u.email FROM grievances g JOIN users u ON u.id=g.user_id WHERE u.campus_id=? ORDER BY CASE g.status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END, g.priority ASC, g.created_at ASC`).all(scopeCampus)
      : db.prepare(`SELECT g.*, u.full_name, u.email FROM grievances g JOIN users u ON u.id=g.user_id ORDER BY CASE g.status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END, g.priority ASC, g.created_at ASC`).all();
    return json(res, 200, { grievances: rows });
  }
  if (pathname.match(/^\/api\/admin\/grievances\/\d+\/action$/) && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN']); if (!user) return;
    const id = Number(pathname.split('/')[4]);
    const { action_note, new_status, priority } = await readBody(req);
    if (!action_note) return json(res, 400, { error: 'action_note required' });
    const g = db.prepare('SELECT g.*, u.campus_id as owner_campus FROM grievances g JOIN users u ON u.id=g.user_id WHERE g.id=?').get(id);
    if (!g) return json(res, 404, { error: 'Grievance not found' });
    if (user.role !== 'SUPER_ADMIN' && user.campus_id && Number(g.owner_campus) !== Number(user.campus_id)) return json(res,403,{error:'Forbidden: campus scope'});
    const status = new_status || g.status;
    const pr = priority ? Number(priority) : g.priority;
    db.prepare('UPDATE grievances SET status=?, priority=? WHERE id=?').run(status, pr, id);
    db.prepare('INSERT INTO grievance_actions(grievance_id,actor_id,action_note,new_status) VALUES(?,?,?,?)').run(id, user.id, String(action_note).slice(0,500), status);
    audit(user.id, 'UPDATE', 'grievance', id, `status=${status}; ${action_note}`);
    return json(res, 200, { ok: true });
  }
  if (pathname === '/api/admin/notices' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN']); if (!user) return;
    const { title, body, category, priority } = await readBody(req);
    if (!title || !body) return json(res, 400, { error: 'title and body required' });
    // AI automation: auto-categorize/priority if not provided
    const text = `${title} ${body}`.toLowerCase();
    let cat = category;
    if (!cat) {
      if (/exam|result|grade|mid|end semester/.test(text)) cat='exam';
      else if (/fee|payment|invoice|dues/.test(text)) cat='fee';
      else if (/placement|drive|recruit|intern/.test(text)) cat='placement';
      else if (/admission|registration|academic|calendar/.test(text)) cat='academic';
      else cat='general';
    }
    let pr = priority;
    if (!pr) pr = /urgent|deadline|last date|immediate|mandatory/.test(text) ? 'high' : 'normal';
    const info = db.prepare('INSERT INTO notices(title,body,category,priority,posted_by) VALUES(?,?,?,?,?)')
      .run(String(title).slice(0,150), String(body).slice(0,4000), cat, pr, user.id);
    audit(user.id, 'CREATE', 'notice', info.lastInsertRowid, title);
    return json(res, 201, { ok: true, id: info.lastInsertRowid, auto: { category: cat, priority: pr } });
  }
  if (pathname === '/api/admin/payments' && method === 'GET') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN']); if (!user) return;
    const rows = db.prepare(`SELECT p.*, i.term, s.roll_no, u.full_name FROM payments p JOIN fee_invoices i ON i.id=p.invoice_id JOIN students s ON s.id=i.student_id JOIN users u ON u.id=s.user_id ORDER BY p.paid_at DESC LIMIT 100`).all();
    return json(res, 200, { payments: rows });
  }

  // PLACEMENTS
  if (pathname === '/api/placements/drives' && method === 'GET') {
    const rows = db.prepare(`SELECT d.*, c.name as company_name, c.sector FROM placement_drives d JOIN companies c ON c.id=d.company_id ORDER BY d.drive_date DESC`).all();
    return json(res, 200, { drives: rows });
  }
  if (pathname === '/api/placements/apply' && method === 'POST') {
    const user = requireAuth(req, res, ['STUDENT']); if (!user) return;
    const { drive_id } = await readBody(req);
    const stu = db.prepare('SELECT id,campus_id FROM students WHERE user_id=?').get(user.id);
    const drive = db.prepare("SELECT * FROM placement_drives WHERE id=? AND status='open'").get(drive_id);
    if (!drive) return json(res, 400, { error: 'Drive not found or closed' });
    try {
      db.prepare('INSERT INTO placement_applications(drive_id,student_id,status) VALUES(?,?,?)').run(drive_id, stu.id, 'applied');
      audit(user.id, 'APPLY', 'placement_drive', drive_id, 'Applied');
      return json(res, 201, { ok: true });
    } catch (e) {
      return json(res, 400, { error: 'Already applied or invalid' });
    }
  }

  // ADMIN MASTERS (B1: multi-campus)
  const adminRoles = ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','ADMISSION_ADMIN','ACADEMIC_ADMIN','EXAM_ADMIN','ACCOUNTS_ADMIN','DEPT_ADMIN','HOD','STAFF'];
  if (pathname === '/api/admin/campuses' && method === 'GET') {
    const user = requireAuth(req, res, adminRoles); if (!user) return;
    return json(res, 200, { campuses: db.prepare('SELECT * FROM campuses ORDER BY id').all() });
  }
  if (pathname === '/api/admin/campuses' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN']); if (!user) return;
    const { code,name,city,state,type,website_url } = await readBody(req);
    if(!code||!name) return json(res,400,{error:'code and name required'});
    try{ const info=db.prepare('INSERT INTO campuses(code,name,city,state,type,website_url,active) VALUES(?,?,?,?,?,?,1)').run(String(code).toUpperCase(),String(name),city||null,state||null,type||'off-campus',website_url||null); audit(user.id,'CREATE','campus',info.lastInsertRowid,code); return json(res,201,{ok:true,id:info.lastInsertRowid}); }
    catch(e){ return json(res,400,{error:'Could not create campus (duplicate code?)'}); }
  }
  if (pathname === '/api/admin/terms' && method === 'GET') {
    const user = requireAuth(req, res, adminRoles); if (!user) return;
    return json(res, 200, { terms: db.prepare('SELECT * FROM academic_terms ORDER BY id DESC').all() });
  }
  if (pathname === '/api/admin/terms' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','ACADEMIC_ADMIN']); if (!user) return;
    const { code,name,start_date,end_date,status } = await readBody(req);
    if(!code||!name) return json(res,400,{error:'code and name required'});
    try{ const info=db.prepare('INSERT INTO academic_terms(code,name,start_date,end_date,status) VALUES(?,?,?,?,?)').run(String(code).toUpperCase(),String(name),start_date||null,end_date||null,status||'planned'); audit(user.id,'CREATE','academic_term',info.lastInsertRowid,code); return json(res,201,{ok:true,id:info.lastInsertRowid}); }
    catch(e){ return json(res,400,{error:'Could not create term (duplicate code?)'}); }
  }
  if (pathname === '/api/admin/departments' && method === 'GET') {
    const user = requireAuth(req, res, adminRoles); if (!user) return;
    const q = parseUrl(req).query;
    const campusId = asInt(q.campus_id, null);
    if (campusId && !userHasCampusAccess(user,campusId)) return json(res,403,{error:'Forbidden: campus scope'});
    const rows = campusId ? db.prepare('SELECT d.*, c.name as campus_name FROM departments d LEFT JOIN campuses c ON c.id=d.campus_id WHERE d.campus_id=? ORDER BY d.name').all(campusId)
      : db.prepare('SELECT d.*, c.name as campus_name FROM departments d LEFT JOIN campuses c ON c.id=d.campus_id ORDER BY c.id,d.name').all();
    return json(res, 200, { departments: rows });
  }
  if (pathname === '/api/admin/departments' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN']); if (!user) return;
    const { code,name,description,campus_id } = await readBody(req);
    if(!code||!name) return json(res,400,{error:'code and name required'});
    if (campus_id && !userHasCampusAccess(user, campus_id)) return json(res,403,{error:'Forbidden: campus scope'});
    try{ const info=db.prepare('INSERT INTO departments(code,name,description,campus_id) VALUES(?,?,?,?)').run(String(code).toUpperCase(),String(name),description||null,asInt(campus_id,null)); audit(user.id,'CREATE','department',info.lastInsertRowid,code); return json(res,201,{ok:true,id:info.lastInsertRowid}); }
    catch(e){ return json(res,400,{error:'Could not create department'}); }
  }
  if (pathname === '/api/admin/programs' && method === 'GET') {
    const user = requireAuth(req, res, adminRoles); if (!user) return;
    const q = parseUrl(req).query; const campusId = asInt(q.campus_id,null);
    if (campusId && !userHasCampusAccess(user,campusId)) return json(res,403,{error:'Forbidden: campus scope'});
    const rows = campusId
      ? db.prepare('SELECT p.*, d.name as department_name, c.name as campus_name FROM programs p JOIN departments d ON d.id=p.department_id LEFT JOIN campuses c ON c.id=p.campus_id WHERE p.campus_id=? ORDER BY p.name').all(campusId)
      : db.prepare('SELECT p.*, d.name as department_name, c.name as campus_name FROM programs p JOIN departments d ON d.id=p.department_id LEFT JOIN campuses c ON c.id=p.campus_id ORDER BY p.name').all();
    return json(res, 200, { programs: rows });
  }
  if (pathname === '/api/admin/programs' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','ACADEMIC_ADMIN']); if (!user) return;
    const { department_id,code,name,degree,duration_years,campus_id } = await readBody(req);
    if(!department_id||!code||!name||!degree) return json(res,400,{error:'department_id, code, name, degree required'});
    const dept = db.prepare('SELECT * FROM departments WHERE id=?').get(asInt(department_id));
    if(!dept) return json(res,400,{error:'Invalid department_id'});
    const campusId = asInt(campus_id, dept.campus_id || null);
    try{ const info=db.prepare('INSERT INTO programs(department_id,code,name,degree,duration_years,campus_id) VALUES(?,?,?,?,?,?)').run(asInt(department_id),String(code).toUpperCase(),String(name),String(degree),asInt(duration_years,4),campusId); audit(user.id,'CREATE','program',info.lastInsertRowid,code); return json(res,201,{ok:true,id:info.lastInsertRowid}); }
    catch(e){ return json(res,400,{error:'Could not create program'}); }
  }
  if (pathname === '/api/admin/courses' && method === 'GET') {
    const user = requireAuth(req, res, adminRoles); if (!user) return;
    const q = parseUrl(req).query; const campusId = asInt(q.campus_id,null);
    if (campusId && !userHasCampusAccess(user,campusId)) return json(res,403,{error:'Forbidden: campus scope'});
    const rows = campusId
      ? db.prepare('SELECT c.*, d.name as department_name FROM courses c JOIN departments d ON d.id=c.department_id WHERE c.campus_id=? ORDER BY c.code').all(campusId)
      : db.prepare('SELECT c.*, d.name as department_name FROM courses c JOIN departments d ON d.id=c.department_id ORDER BY c.code').all();
    return json(res, 200, { courses: rows });
  }
  if (pathname === '/api/admin/courses' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','ACADEMIC_ADMIN','HOD']); if (!user) return;
    const { department_id,code,title,credits,campus_id } = await readBody(req);
    if(!department_id||!code||!title) return json(res,400,{error:'department_id, code, title required'});
    const dept = db.prepare('SELECT * FROM departments WHERE id=?').get(asInt(department_id));
    if(!dept) return json(res,400,{error:'Invalid department_id'});
    try{ const info=db.prepare('INSERT INTO courses(department_id,code,title,credits,campus_id) VALUES(?,?,?,?,?)').run(asInt(department_id),String(code).toUpperCase(),String(title),asInt(credits,3),asInt(campus_id, dept.campus_id||null)); audit(user.id,'CREATE','course',info.lastInsertRowid,code); searchIndex=null; return json(res,201,{ok:true,id:info.lastInsertRowid}); }
    catch(e){ return json(res,400,{error:'Could not create course'}); }
  }
  if (pathname === '/api/admin/offerings' && method === 'GET') {
    const user = requireAuth(req, res, adminRoles); if (!user) return;
    const q=parseUrl(req).query; const campusId=asInt(q.campus_id,null);
    if (campusId && !userHasCampusAccess(user,campusId)) return json(res,403,{error:'Forbidden: campus scope'});
    const sql = `SELECT o.*, c.code,c.title, u.full_name as faculty_name, c.campus_id FROM course_offerings o JOIN courses c ON c.id=o.course_id LEFT JOIN faculty f ON f.id=o.faculty_id LEFT JOIN users u ON u.id=f.user_id ${campusId?'WHERE o.campus_id=? OR c.campus_id=?':''} ORDER BY o.term DESC,c.code`;
    const rows = campusId ? db.prepare(sql).all(campusId,campusId) : db.prepare(sql.replace('WHERE o.campus_id=? OR c.campus_id=?','')).all();
    return json(res, 200, { offerings: rows });
  }
  if (pathname === '/api/admin/offerings' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','ACADEMIC_ADMIN','HOD']); if (!user) return;
    const { course_id,faculty_id,term,section,room,day_of_week,start_hour,end_hour,capacity,campus_id } = await readBody(req);
    if(!course_id||!term) return json(res,400,{error:'course_id and term required'});
    const course = db.prepare('SELECT * FROM courses WHERE id=?').get(asInt(course_id));
    if(!course) return json(res,400,{error:'Invalid course_id'});
    const candidate = { day_of_week: asInt(day_of_week,null), start_hour: asInt(start_hour,null), end_hour: asInt(end_hour,null), room: room||null };
    if (candidate.day_of_week && candidate.start_hour!=null && candidate.end_hour!=null) {
      if (candidate.start_hour >= candidate.end_hour) return json(res,400,{error:'start_hour must be < end_hour'});
      const sameTerm = db.prepare('SELECT * FROM course_offerings WHERE term=?').all(String(term));
      const roomConflict = sameTerm.find(o => o.room && candidate.room && o.room===candidate.room && hasTimeConflict([o], candidate));
      if (roomConflict) return json(res,409,{error:'Room/time conflict detected', conflict: {id:roomConflict.id, room:roomConflict.room}});
    }
    const info=db.prepare('INSERT INTO course_offerings(course_id,faculty_id,term,section,room,day_of_week,start_hour,end_hour,capacity,campus_id) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(asInt(course_id), faculty_id?asInt(faculty_id):null, String(term), String(section||'A'), room||null, candidate.day_of_week, candidate.start_hour, candidate.end_hour, asInt(capacity,60), asInt(campus_id, course.campus_id||null));
    audit(user.id,'CREATE','course_offering',info.lastInsertRowid,`${term}`);
    return json(res,201,{ok:true,id:info.lastInsertRowid});
  }

  // B1: Batches
  if (pathname === '/api/admin/batches' && method === 'GET') {
    const user = requireAuth(req, res, adminRoles); if (!user) return;
    const q=parseUrl(req).query; const campusId=asInt(q.campus_id,null);
    if (campusId && !userHasCampusAccess(user,campusId)) return json(res,403,{error:'Forbidden: campus scope'});
    const rows = campusId ? db.prepare('SELECT b.*, p.name as program_name, c.name as campus_name FROM batches b LEFT JOIN programs p ON p.id=b.program_id LEFT JOIN campuses c ON c.id=b.campus_id WHERE b.campus_id=? ORDER BY b.start_year DESC').all(campusId)
      : db.prepare('SELECT b.*, p.name as program_name, c.name as campus_name FROM batches b LEFT JOIN programs p ON p.id=b.program_id LEFT JOIN campuses c ON c.id=b.campus_id ORDER BY b.start_year DESC').all();
    return json(res,200,{batches:rows});
  }
  if (pathname === '/api/admin/batches' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','ACADEMIC_ADMIN']); if (!user) return;
    const { campus_id, program_id, name, start_year, end_year } = await readBody(req);
    if(!name) return json(res,400,{error:'name required'});
    const info = db.prepare('INSERT INTO batches(campus_id,program_id,name,start_year,end_year,active) VALUES(?,?,?,?,?,1)').run(asInt(campus_id,null), asInt(program_id,null), String(name), asInt(start_year,null), asInt(end_year,null));
    audit(user.id,'CREATE','batch',info.lastInsertRowid,name);
    return json(res,201,{ok:true,id:info.lastInsertRowid});
  }

  // B1: Role scopes
  if (pathname === '/api/admin/role-scopes' && method === 'GET') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN']); if (!user) return;
    const q=parseUrl(req).query; const userId=asInt(q.user_id,null);
    const rows = userId ? db.prepare(`SELECT urs.*, r.name as role_name, c.name as campus_name, d.name as department_name FROM user_role_scopes urs JOIN roles r ON r.id=urs.role_id LEFT JOIN campuses c ON c.id=urs.campus_id LEFT JOIN departments d ON d.id=urs.department_id WHERE urs.user_id=? ORDER BY urs.id DESC`).all(userId)
      : db.prepare(`SELECT urs.*, r.name as role_name, c.name as campus_name, d.name as department_name, u.email as user_email FROM user_role_scopes urs JOIN roles r ON r.id=urs.role_id JOIN users u ON u.id=urs.user_id LEFT JOIN campuses c ON c.id=urs.campus_id LEFT JOIN departments d ON d.id=urs.department_id ORDER BY urs.id DESC LIMIT 200`).all();
    return json(res,200,{role_scopes:rows});
  }
  if (pathname === '/api/admin/role-scopes' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN']); if (!user) return;
    const { user_id, role_name, campus_id, department_id, program_id } = await readBody(req);
    if(!user_id || !role_name) return json(res,400,{error:'user_id and role_name required'});
    const role = db.prepare('SELECT id FROM roles WHERE name=?').get(String(role_name).toUpperCase());
    if(!role) return json(res,400,{error:'Invalid role_name'});
    const info = db.prepare('INSERT INTO user_role_scopes(user_id,role_id,campus_id,department_id,program_id,active) VALUES(?,?,?,?,?,1)').run(asInt(user_id), role.id, asInt(campus_id,null), asInt(department_id,null), asInt(program_id,null));
    audit(user.id,'ASSIGN_ROLE_SCOPE','user_role_scope',info.lastInsertRowid,`${user_id}:${role_name}`);
    return json(res,201,{ok:true,id:info.lastInsertRowid});
  }

  // B1: CSV import (dry-run/commit) for students/faculty
  if (pathname === '/api/admin/import/users' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN']); if (!user) return;
    const body = await readBody(req);
    const { type, campus_code, csv, commit } = body;
    if(!type || !csv) return json(res,400,{error:'type and csv required (type=student|faculty)'});
    const campus = campus_code ? db.prepare('SELECT * FROM campuses WHERE code=?').get(String(campus_code).toUpperCase()) : db.prepare("SELECT * FROM campuses WHERE code='MESRA'").get();
    if(!campus) return json(res,400,{error:'Invalid campus_code'});
    if(!userHasCampusAccess(user,campus.id)) return json(res,403,{error:'Forbidden: campus scope'});
    const lines = String(csv).replace(/\r\n/g,'\n').split('\n').filter(l=>l.trim().length>0);
    if(lines.length < 2) return json(res,400,{error:'CSV must have header + at least 1 row'});
    const headers = lines[0].split(',').map(h=>h.trim().toLowerCase());
    const rows = lines.slice(1).map((line,idx)=>{
      const cols = line.split(',').map(c=>c.trim());
      const obj = {}; headers.forEach((h,i)=>obj[h]=cols[i] ?? '');
      return {row_no: idx+2, ...obj};
    });
    const result = { total: rows.length, ok: 0, failed: 0, errors: [], created: [] };
    const dryRun = !commit;
    const tx = () => {
      for (const r of rows) {
        try {
          const email = String(r.email||'').toLowerCase().trim();
          const full_name = String(r.full_name||'').trim();
          if(!email || !full_name) throw new Error('email and full_name required');
          if(!isEmail(email)) throw new Error('invalid email');
          const roleName = type === 'faculty' ? 'FACULTY' : 'STUDENT';
          const role = db.prepare('SELECT id FROM roles WHERE name=?').get(roleName);
          if(!role) throw new Error('role missing');
          const existing = db.prepare('SELECT id FROM users WHERE email=?').get(email);
          if(existing) throw new Error('email already exists');
          if (type === 'faculty') {
            const dept = db.prepare('SELECT id FROM departments WHERE campus_id=? AND code=?').get(campus.id, String(r.department_code||'').toUpperCase());
            if(!dept) throw new Error('department_code not found for campus');
          } else {
            const prog = db.prepare('SELECT id FROM programs WHERE campus_id=? AND code=?').get(campus.id, String(r.program_code||'').toUpperCase());
            if(!prog) throw new Error('program_code not found for campus');
          }
          if (dryRun) { result.ok++; continue; }
          const tempPass = crypto.randomBytes(6).toString('base64url');
          const userId = db.prepare('INSERT INTO users(email,password_hash,full_name,role_id,status,campus_id,must_reset_password) VALUES(?,?,?,?,?,?,1)')
            .run(email, hashPassword(tempPass), full_name, role.id, 'active', campus.id).lastInsertRowid;
          db.prepare('INSERT INTO user_role_scopes(user_id,role_id,campus_id,active) VALUES(?,?,?,1)').run(userId, role.id, campus.id);
          const token = crypto.randomBytes(24).toString('hex');
          db.prepare("INSERT INTO invitations(user_id,token,purpose,expires_at) VALUES(?,?,?,datetime('now','+7 days'))").run(userId, token, 'activate');
          if (type === 'faculty') {
            const dept = db.prepare('SELECT id FROM departments WHERE campus_id=? AND code=?').get(campus.id, String(r.department_code||'').toUpperCase());
            if(!dept) throw new Error('department_code not found for campus');
            db.prepare('INSERT INTO faculty(user_id,emp_code,department_id,designation,campus_id) VALUES(?,?,?,?,?)')
              .run(userId, String(r.emp_code||`EMP${userId}`), dept.id, r.designation||'Faculty', campus.id);
          } else {
            const prog = db.prepare('SELECT id FROM programs WHERE campus_id=? AND code=?').get(campus.id, String(r.program_code||'').toUpperCase());
            if(!prog) throw new Error('program_code not found for campus');
            db.prepare('INSERT INTO students(user_id,roll_no,program_id,batch_year,semester,phone,hostel_status,campus_id) VALUES(?,?,?,?,?,?,?,?)')
              .run(userId, String(r.roll_no||`ROLL/${userId}`), prog.id, asInt(r.batch_year, new Date().getFullYear()), asInt(r.semester,1), r.phone||null, r.hostel_status||'day-scholar', campus.id);
          }
          result.ok++; result.created.push({email, role:roleName, activation_token: token});
        } catch(e) {
          result.failed++; result.errors.push({row:r.row_no, email:r.email||'', error:e.message});
        }
      }
    };
    if (dryRun) tx(); else db.exec('BEGIN'); try { if(!dryRun) tx(); if(!dryRun) db.exec('COMMIT'); } catch(e){ if(!dryRun) db.exec('ROLLBACK'); return json(res,500,{error:'Import failed'}); }
    const job = db.prepare('INSERT INTO import_jobs(campus_id,type,file_name,status,summary_json,created_by) VALUES(?,?,?,?,?,?)')
      .run(campus.id, String(type), body.file_name||'upload.csv', dryRun?'dry_run':'committed', JSON.stringify({total:result.total,ok:result.ok,failed:result.failed}), user.id);
    audit(user.id, dryRun?'IMPORT_DRY_RUN':'IMPORT_COMMIT', 'import_job', job.lastInsertRowid, type);
    return json(res,200,{ok:true,dry_run:dryRun,campus:campus.code,job_id:job.lastInsertRowid,...result});
  }

  if (pathname === '/api/admin/import/jobs' && method === 'GET') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN']); if (!user) return;
    const rows = db.prepare(`SELECT j.*, c.name as campus_name, u.full_name as created_by_name FROM import_jobs j LEFT JOIN campuses c ON c.id=j.campus_id LEFT JOIN users u ON u.id=j.created_by ORDER BY j.id DESC LIMIT 100`).all();
    return json(res,200,{jobs:rows});
  }

  // B2 FULL: registration windows
  if (pathname === '/api/admin/registration-windows' && method === 'GET') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','ACADEMIC_ADMIN']); if (!user) return;
    return json(res,200,{windows: db.prepare(`SELECT rw.*, c.name as campus_name, u.full_name as created_by_name FROM registration_windows rw LEFT JOIN campuses c ON c.id=rw.campus_id LEFT JOIN users u ON u.id=rw.created_by ORDER BY rw.id DESC`).all()});
  }
  if (pathname === '/api/admin/registration-windows' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','ACADEMIC_ADMIN']); if (!user) return;
    const { campus_id, term_code, start_at, end_at, status } = await readBody(req);
    if(!term_code || !start_at || !end_at) return json(res,400,{error:'term_code,start_at,end_at required'});
    if(campus_id && !userHasCampusAccess(user,campus_id)) return json(res,403,{error:'Forbidden: campus scope'});
    const cid = asInt(campus_id, null);
    const st = status==='closed'?'closed':'open';
    const existing = db.prepare('SELECT id FROM registration_windows WHERE term_code=? AND ((campus_id IS NULL AND ? IS NULL) OR campus_id=?) AND status=?').get(String(term_code), cid, cid, st);
    if (existing) return json(res,409,{error:'Open registration window already exists for this campus/term'});
    const info = db.prepare('INSERT INTO registration_windows(campus_id,term_code,start_at,end_at,status,created_by) VALUES(?,?,?,?,?,?)').run(cid, String(term_code), String(start_at), String(end_at), st, user.id);
    audit(user.id,'CREATE','registration_window',info.lastInsertRowid,term_code);
    return json(res,201,{ok:true,id:info.lastInsertRowid});
  }

  // B2 FULL: add/drop requests
  if (pathname === '/api/student/add-drop' && method === 'GET') {
    const user = requireAuth(req, res, ['STUDENT']); if (!user) return;
    const stu = db.prepare('SELECT id,campus_id FROM students WHERE user_id=?').get(user.id);
    if(!stu) return json(res,404,{error:'Student profile not found'});
    const rows = db.prepare(`SELECT adr.*, c.code as course_code, c.title as course_title, o.term FROM add_drop_requests adr JOIN course_offerings o ON o.id=adr.offering_id JOIN courses c ON c.id=o.course_id WHERE adr.student_id=? ORDER BY adr.id DESC`).all(stu.id);
    return json(res,200,{requests:rows});
  }
  if (pathname === '/api/student/add-drop' && method === 'POST') {
    const user = requireAuth(req, res, ['STUDENT']); if (!user) return;
    const { offering_id, action, reason } = await readBody(req);
    const stu = db.prepare('SELECT id,campus_id FROM students WHERE user_id=?').get(user.id);
    if(!stu) return json(res,404,{error:'Student profile not found'});
    const off = db.prepare('SELECT * FROM course_offerings WHERE id=?').get(asInt(offering_id));
    if(!off) return json(res,404,{error:'Offering not found'});
    const act = String(action||'').toLowerCase();
    if(!['add','drop'].includes(act)) return json(res,400,{error:'action must be add or drop'});
    if(act==='drop') {
      const enr = db.prepare("SELECT id FROM enrollments WHERE student_id=? AND offering_id=? AND status='enrolled'").get(stu.id, off.id);
      if(!enr) return json(res,400,{error:'Not enrolled in offering'});
    }
    if(act==='add') {
      const term = db.prepare('SELECT * FROM academic_terms WHERE code=?').get(off.term);
      if (term && term.status !== 'active') return json(res,409,{error:`Registration closed for term ${off.term}`});
      const win = db.prepare(`SELECT * FROM registration_windows WHERE term_code=? AND status='open' AND (campus_id IS NULL OR campus_id=?) ORDER BY id DESC LIMIT 1`).get(off.term, stu.campus_id || null);
      const anyWin = db.prepare(`SELECT COUNT(*) c FROM registration_windows WHERE term_code=?`).get(off.term).c;
      if (anyWin > 0 && !win) return json(res,409,{error:'Registration window is closed for this term/campus'});
    }
    const info = db.prepare('INSERT INTO add_drop_requests(student_id,offering_id,action,reason,status) VALUES(?,?,?,?,?)').run(stu.id, off.id, act, reason||null, 'pending');
    audit(user.id,'ADD_DROP_REQUEST','add_drop_request',info.lastInsertRowid,act);
    return json(res,201,{ok:true,id:info.lastInsertRowid,status:'pending'});
  }
  if (pathname === '/api/admin/add-drop' && method === 'GET') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','ACADEMIC_ADMIN']); if (!user) return;
    const rows = db.prepare(`SELECT adr.*, s.roll_no, u.full_name as student_name, c.code as course_code, c.title as course_title, o.term FROM add_drop_requests adr JOIN students s ON s.id=adr.student_id JOIN users u ON u.id=s.user_id JOIN course_offerings o ON o.id=adr.offering_id JOIN courses c ON c.id=o.course_id ORDER BY adr.id DESC LIMIT 200`).all();
    return json(res,200,{requests:rows});
  }
  if (pathname === '/api/admin/add-drop/review' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','ACADEMIC_ADMIN']); if (!user) return;
    const { request_id, decision } = await readBody(req);
    const reqRow = db.prepare(`SELECT adr.*, s.campus_id as student_campus_id, co.campus_id as offering_campus_id
      FROM add_drop_requests adr JOIN students s ON s.id=adr.student_id JOIN course_offerings co ON co.id=adr.offering_id WHERE adr.id=?`).get(asInt(request_id));
    if(!reqRow) return json(res,404,{error:'Request not found'});
    const reqCampus = reqRow.offering_campus_id || reqRow.student_campus_id;
    if (reqCampus && !userHasCampusAccess(user, reqCampus)) return json(res,403,{error:'Forbidden: campus scope'});
    if(reqRow.status !== 'pending') return json(res,400,{error:'Request already reviewed'});
    const dec = String(decision||'').toLowerCase();
    if(!['approved','rejected'].includes(dec)) return json(res,400,{error:'decision must be approved or rejected'});
    if (dec === 'approved') {
      if (reqRow.action === 'add') {
        const off = db.prepare('SELECT * FROM course_offerings WHERE id=?').get(reqRow.offering_id);
        if(!off) return json(res,404,{error:'Offering not found'});
        const exists = db.prepare("SELECT id,status FROM enrollments WHERE student_id=? AND offering_id=?").get(reqRow.student_id, reqRow.offering_id);
        const count = db.prepare("SELECT COUNT(*) c FROM enrollments WHERE offering_id=? AND status='enrolled'").get(off.id).c;
        if ((!exists || exists.status!=='enrolled') && count >= (off.capacity||60)) return json(res,409,{error:'Capacity full'});
        const my = db.prepare(`SELECT o.* FROM enrollments e JOIN course_offerings o ON o.id=e.offering_id WHERE e.student_id=? AND e.status='enrolled'`).all(reqRow.student_id);
        const conflict = my.find(o => o.id !== off.id && hasTimeConflict([o], off));
        if (conflict) return json(res,409,{error:'Timetable conflict', conflict:{offering_id:conflict.id}});
        if (!exists) db.prepare("INSERT INTO enrollments(student_id,offering_id,status) VALUES(?,?, 'enrolled')").run(reqRow.student_id, reqRow.offering_id);
        else if (exists.status !== 'enrolled') db.prepare("UPDATE enrollments SET status='enrolled' WHERE id=?").run(exists.id);
      } else if (reqRow.action === 'drop') {
        db.prepare("UPDATE enrollments SET status='dropped' WHERE student_id=? AND offering_id=?").run(reqRow.student_id, reqRow.offering_id);
      }
    }
    db.prepare("UPDATE add_drop_requests SET status=?, reviewed_by=?, reviewed_at=datetime('now') WHERE id=?").run(dec, user.id, reqRow.id);
    audit(user.id,'ADD_DROP_REVIEW','add_drop_request',reqRow.id,dec);
    return json(res,200,{ok:true,status:dec});
  }

  // B2 FULL: attendance lock
  if (pathname === '/api/faculty/attendance/lock' && method === 'POST') {
    const user = requireAuth(req, res, ['FACULTY','ADMIN','SUPER_ADMIN']); if (!user) return;
    const { offering_id, att_date } = await readBody(req);
    const off = db.prepare('SELECT * FROM course_offerings WHERE id=?').get(asInt(offering_id));
    if(!off) return json(res,404,{error:'Offering not found'});
    if (user.role === 'FACULTY') {
      const fac = db.prepare('SELECT id FROM faculty WHERE user_id=?').get(user.id);
      if(!fac || off.faculty_id !== fac.id) return json(res,403,{error:'Forbidden'});
    }
    try {
      db.prepare('INSERT INTO attendance_locks(offering_id,att_date,locked_by) VALUES(?,?,?)').run(off.id, String(att_date), user.id);
      db.prepare('UPDATE attendance SET locked=1 WHERE att_date=? AND enrollment_id IN (SELECT id FROM enrollments WHERE offering_id=?)').run(String(att_date), off.id);
      audit(user.id,'LOCK_ATTENDANCE','course_offering',off.id,String(att_date));
      return json(res,200,{ok:true,locked:true});
    } catch(e) { return json(res,400,{error:'Already locked or invalid'}); }
  }

  // B2 FULL: assessment submit/lock
  if (pathname === '/api/faculty/assessment/lock' && method === 'POST') {
    const user = requireAuth(req, res, ['FACULTY','ADMIN','SUPER_ADMIN']); if (!user) return;
    const { offering_id, component } = await readBody(req);
    const off = db.prepare('SELECT * FROM course_offerings WHERE id=?').get(asInt(offering_id));
    if(!off) return json(res,404,{error:'Offering not found'});
    if (user.role === 'FACULTY') {
      const fac = db.prepare('SELECT id FROM faculty WHERE user_id=?').get(user.id);
      if(!fac || off.faculty_id !== fac.id) return json(res,403,{error:'Forbidden'});
    }
    const comp = String(component||'').trim().toLowerCase();
    if(!comp) return json(res,400,{error:'component required'});
    try {
      db.prepare('INSERT INTO assessment_locks(offering_id,component,locked_by) VALUES(?,?,?)').run(off.id, comp, user.id);
      db.prepare("UPDATE assessments SET locked=1, submitted_by=?, submitted_at=datetime('now') WHERE component=? AND enrollment_id IN (SELECT id FROM enrollments WHERE offering_id=?)").run(user.id, comp, off.id);
      audit(user.id,'LOCK_ASSESSMENT','course_offering',off.id,comp);
      return json(res,200,{ok:true,locked:true});
    } catch(e) { return json(res,400,{error:'Already locked or invalid'}); }
  }

  // B2 FULL: publish results
  if (pathname === '/api/admin/results/publish' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','EXAM_ADMIN','CAMPUS_ADMIN']); if (!user) return;
    const { term_code, campus_id, note } = await readBody(req);
    if(!term_code) return json(res,400,{error:'term_code required'});
    const info = db.prepare('INSERT INTO result_publications(term_code,campus_id,published_by,note) VALUES(?,?,?,?)').run(String(term_code), asInt(campus_id,null), user.id, note||null);
    audit(user.id,'PUBLISH_RESULTS','term',term_code,note||'');
    return json(res,201,{ok:true,id:info.lastInsertRowid});
  }
  if (pathname === '/api/admin/results' && method === 'GET') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','EXAM_ADMIN','CAMPUS_ADMIN','ACADEMIC_ADMIN']); if (!user) return;
    const rows = db.prepare(`SELECT rp.*, c.name as campus_name, u.full_name as published_by_name FROM result_publications rp LEFT JOIN campuses c ON c.id=rp.campus_id LEFT JOIN users u ON u.id=rp.published_by ORDER BY rp.id DESC`).all();
    return json(res,200,{publications:rows});
  }

  // B3: FEES
  if (pathname === '/api/admin/fees/structures' && method === 'GET') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','ACCOUNTS_ADMIN']); if (!user) return;
    return json(res,200,{structures: db.prepare(`SELECT fs.*, c.name as campus_name, p.name as program_name FROM fee_structures fs LEFT JOIN campuses c ON c.id=fs.campus_id LEFT JOIN programs p ON p.id=fs.program_id ORDER BY fs.id DESC`).all()});
  }
  if (pathname === '/api/admin/fees/structures' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','ACCOUNTS_ADMIN']); if (!user) return;
    const { campus_id, program_id, term_code, head, amount, category } = await readBody(req);
    if(!term_code || !head || amount==null) return json(res,400,{error:'term_code, head, amount required'});
    const info = db.prepare('INSERT INTO fee_structures(campus_id,program_id,term_code,head,amount,category) VALUES(?,?,?,?,?,?)').run(asInt(campus_id,null),asInt(program_id,null),String(term_code),String(head),Number(amount),String(category||'general'));
    audit(user.id,'CREATE','fee_structure',info.lastInsertRowid,head);
    return json(res,201,{ok:true,id:info.lastInsertRowid});
  }
  if (pathname === '/api/admin/fees/refunds' && method === 'GET') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','ACCOUNTS_ADMIN']); if (!user) return;
    return json(res,200,{refunds: db.prepare(`SELECT r.*, u.full_name as requested_by_name FROM refunds r LEFT JOIN users u ON u.id=r.requested_by ORDER BY r.id DESC`).all()});
  }
  if (pathname === '/api/admin/fees/refunds' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','ACCOUNTS_ADMIN','STUDENT']); if (!user) return;
    const { invoice_id, amount, reason } = await readBody(req);
    const inv = db.prepare('SELECT * FROM fee_invoices WHERE id=?').get(asInt(invoice_id));
    if(!inv) return json(res,404,{error:'Invoice not found'});
    if(user.role==='STUDENT'){
      const stu = db.prepare('SELECT id FROM students WHERE user_id=?').get(user.id);
      if(!stu || stu.id !== inv.student_id) return json(res,403,{error:'Forbidden'});
    }
    const info = db.prepare('INSERT INTO refunds(invoice_id,amount,reason,status,requested_by) VALUES(?,?,?,?,?)').run(inv.id, Number(amount||0), reason||null,'pending',user.id);
    audit(user.id,'CREATE','refund',info.lastInsertRowid,String(invoice_id));
    return json(res,201,{ok:true,id:info.lastInsertRowid});
  }
  if (pathname === '/api/admin/fees/refunds/review' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','ACCOUNTS_ADMIN']); if (!user) return;
    const { refund_id, decision } = await readBody(req);
    const r = db.prepare('SELECT r.*, i.campus_id as invoice_campus_id FROM refunds r JOIN fee_invoices i ON i.id=r.invoice_id WHERE r.id=?').get(asInt(refund_id));
    if(!r) return json(res,404,{error:'Refund not found'});
    if(r.invoice_campus_id && !userHasCampusAccess(user, r.invoice_campus_id)) return json(res,403,{error:'Forbidden: campus scope'});
    const dec = String(decision||'').toLowerCase();
    if(!['approved','rejected','paid'].includes(dec)) return json(res,400,{error:'Invalid decision'});
    db.prepare('UPDATE refunds SET status=?, approved_by=? WHERE id=?').run(dec, user.id, r.id);
    audit(user.id,'REVIEW','refund',r.id,dec);
    return json(res,200,{ok:true,status:dec});
  }
  if (pathname === '/api/admin/fees/invoices' && method === 'GET') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','ACCOUNTS_ADMIN']); if (!user) return;
    const rows = db.prepare(`SELECT fi.*, s.roll_no, u.full_name as student_name, c.name as campus_name FROM fee_invoices fi JOIN students s ON s.id=fi.student_id JOIN users u ON u.id=s.user_id LEFT JOIN campuses c ON c.id=fi.campus_id ORDER BY fi.id DESC LIMIT 200`).all();
    return json(res,200,{invoices:rows});
  }
  if (pathname === '/api/admin/fees/invoices' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','ACCOUNTS_ADMIN']); if (!user) return;
    const { student_id, term, amount_due, due_date, campus_id } = await readBody(req);
    if(!student_id || !term || amount_due == null) return json(res,400,{error:'student_id, term, amount_due required'});
    const stu = db.prepare('SELECT * FROM students WHERE id=?').get(asInt(student_id));
    if(!stu) return json(res,404,{error:'Student not found'});
    const cid = asInt(campus_id, stu.campus_id || null);
    if(cid && !userHasCampusAccess(user,cid)) return json(res,403,{error:'Forbidden: campus scope'});
    const info = db.prepare('INSERT INTO fee_invoices(student_id,term,amount_due,amount_paid,status,due_date,campus_id) VALUES(?,?,?,?,?,?,?)')
      .run(stu.id, String(term), Number(amount_due), 0, 'due', due_date||null, cid);
    audit(user.id,'CREATE','fee_invoice',info.lastInsertRowid,String(term));
    return json(res,201,{ok:true,id:info.lastInsertRowid});
  }
  if (pathname === '/api/admin/fees/payments' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','ACCOUNTS_ADMIN']); if (!user) return;
    const { invoice_id, amount, method, txn_ref } = await readBody(req);
    const inv = db.prepare('SELECT * FROM fee_invoices WHERE id=?').get(asInt(invoice_id));
    if(!inv) return json(res,404,{error:'Invoice not found'});
    if(inv.campus_id && !userHasCampusAccess(user, inv.campus_id)) return json(res,403,{error:'Forbidden: campus scope'});
    const amt = Number(amount);
    if(!(amt>0)) return json(res,400,{error:'amount must be > 0'});
    const alreadyPaid = Number(inv.amount_paid || 0);
    if (alreadyPaid + amt > Number(inv.amount_due) + 0.01) return json(res,400,{error:'Payment exceeds amount due'});
    const ref = String(txn_ref || `TXN-${Date.now()}-${Math.random().toString(36).slice(2,8)}`);
    const existing = db.prepare('SELECT id FROM payments WHERE txn_ref=?').get(ref);
    if(existing) return json(res,409,{error:'Duplicate txn_ref (idempotent)'});
    db.prepare('INSERT INTO payments(invoice_id,amount,method,txn_ref,received_by) VALUES(?,?,?,?,?)').run(inv.id, amt, String(method||'cash'), ref, user.id);
    const paid = db.prepare('SELECT COALESCE(SUM(amount),0) s FROM payments WHERE invoice_id=?').get(inv.id).s;
    const status = paid >= inv.amount_due ? 'paid' : (paid > 0 ? 'partial' : 'due');
    db.prepare('UPDATE fee_invoices SET amount_paid=?, status=? WHERE id=?').run(paid, status, inv.id);
    audit(user.id,'RECORD_PAYMENT','payment',ref,`invoice=${inv.id}`);
    return json(res,201,{ok:true,txn_ref:ref,amount_paid:paid,status});
  }

  // B5: audit
  if (pathname === '/api/admin/audit' && method === 'GET') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN']); if (!user) return;
    const {limit,offset} = pageLimit(req,200,50);
    const rows = db.prepare(`SELECT a.*, u.email FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.created_at DESC LIMIT ? OFFSET ?`).all(limit, offset);
    return json(res,200,{audit:rows, limit, offset});
  }

  // B4: ADMISSIONS
  if (pathname === '/api/public/admissions/apply' && method === 'POST') {
    const { campus_id, program_id, applicant_name, email, phone } = await readBody(req);
    if(!applicant_name || String(applicant_name).trim().length < 2 || !isEmail(email)) return json(res,400,{error:'valid applicant_name and email required'});
    const info = db.prepare('INSERT INTO admission_applications(campus_id,program_id,applicant_name,email,phone,status) VALUES(?,?,?,?,?,?)')
      .run(asInt(campus_id,null), asInt(program_id,null), String(applicant_name).slice(0,120), String(email).toLowerCase(), phone||null, 'submitted');
    return json(res,201,{ok:true,application_id:info.lastInsertRowid,status:'submitted'});
  }
  if (pathname === '/api/admin/admissions' && method === 'GET') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','ADMISSION_ADMIN']); if (!user) return;
    const q=parseUrl(req).query; const campusId=asInt(q.campus_id,null);
    const scopeCampus = (['ADMIN','SUPER_ADMIN'].includes(user.role)) ? campusId : (user.campus_id || campusId);
    if (scopeCampus && !userHasCampusAccess(user, scopeCampus)) return json(res,403,{error:'Forbidden: campus scope'});
    const rows = scopeCampus
      ? db.prepare(`SELECT aa.*, c.name as campus_name, p.name as program_name FROM admission_applications aa LEFT JOIN campuses c ON c.id=aa.campus_id LEFT JOIN programs p ON p.id=aa.program_id WHERE aa.campus_id=? ORDER BY aa.id DESC LIMIT 200`).all(scopeCampus)
      : db.prepare(`SELECT aa.*, c.name as campus_name, p.name as program_name FROM admission_applications aa LEFT JOIN campuses c ON c.id=aa.campus_id LEFT JOIN programs p ON p.id=aa.program_id ORDER BY aa.id DESC LIMIT 200`).all();
    return json(res,200,{applications:rows});
  }
  if (pathname === '/api/admin/admissions/review' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','ADMISSION_ADMIN']); if (!user) return;
    const { application_id, status, score } = await readBody(req);
    const app = db.prepare('SELECT * FROM admission_applications WHERE id=?').get(asInt(application_id));
    if(!app) return json(res,404,{error:'Application not found'});
    if(app.campus_id && !userHasCampusAccess(user, app.campus_id)) return json(res,403,{error:'Forbidden: campus scope'});
    if(app.campus_id && !userHasCampusAccess(user, app.campus_id)) return json(res,403,{error:'Forbidden: campus scope'});
    const st = String(status||'').toLowerCase();
    if(!['under_review','accepted','rejected','converted'].includes(st)) return json(res,400,{error:'Invalid status'});
    db.prepare('UPDATE admission_applications SET status=?, score=? WHERE id=?').run(st, score==null?app.score:Number(score), app.id);
    audit(user.id,'REVIEW','admission_application',app.id,st);
    return json(res,200,{ok:true,status:st});
  }
  if (pathname === '/api/admin/admissions/convert' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','ADMISSION_ADMIN']); if (!user) return;
    const { application_id, roll_no, password } = await readBody(req);
    const app = db.prepare('SELECT * FROM admission_applications WHERE id=?').get(asInt(application_id));
    if(!app) return json(res,404,{error:'Application not found'});
    if(!['accepted','converted'].includes(app.status)) return json(res,400,{error:'Application must be accepted before conversion'});
    if(!app.program_id) return json(res,400,{error:'Application missing program_id'});
    const exists = db.prepare('SELECT id FROM users WHERE email=?').get(String(app.email).toLowerCase());
    if(exists) return json(res,409,{error:'User already exists for this email'});
    const prog = db.prepare('SELECT * FROM programs WHERE id=?').get(app.program_id);
    if(!prog) return json(res,400,{error:'Invalid program'});
    const role = db.prepare("SELECT id FROM roles WHERE name='STUDENT'").get();
    const tempPass = String(password || crypto.randomBytes(6).toString('base64url'));
    const userId = db.prepare('INSERT INTO users(email,password_hash,full_name,role_id,status,campus_id,must_reset_password) VALUES(?,?,?,?,?,?,1)')
      .run(String(app.email).toLowerCase(), hashPassword(tempPass), app.applicant_name, role.id, 'active', app.campus_id || prog.campus_id || null).lastInsertRowid;
    db.prepare('INSERT INTO user_role_scopes(user_id,role_id,campus_id,active) VALUES(?,?,?,1)').run(userId, role.id, app.campus_id || prog.campus_id || null);
    const stuId = db.prepare('INSERT INTO students(user_id,roll_no,program_id,batch_year,semester,phone,hostel_status,campus_id) VALUES(?,?,?,?,?,?,?,?)')
      .run(userId, String(roll_no||`ADM/${app.id}`), prog.id, new Date().getFullYear(), 1, app.phone||null, 'day-scholar', app.campus_id || prog.campus_id || null).lastInsertRowid;
    db.prepare("UPDATE admission_applications SET status='converted' WHERE id=?").run(app.id);
    audit(user.id,'CONVERT','admission_application',app.id,`student=${stuId}`);
    return json(res,201,{ok:true,user_id:userId,student_id:stuId,invite:'created',must_reset_password:true});
  }

  // B4: EXAMS
  if (pathname === '/api/admin/exams/sessions' && method === 'GET') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','EXAM_ADMIN','ACADEMIC_ADMIN']); if (!user) return;
    const q=parseUrl(req).query; const campusId=asInt(q.campus_id,null);
    const scopeCampus = (['ADMIN','SUPER_ADMIN'].includes(user.role)) ? campusId : (user.campus_id || campusId);
    if (scopeCampus && !userHasCampusAccess(user, scopeCampus)) return json(res,403,{error:'Forbidden: campus scope'});
    const rows = scopeCampus
      ? db.prepare(`SELECT es.*, c.name as campus_name FROM exam_sessions es LEFT JOIN campuses c ON c.id=es.campus_id WHERE es.campus_id=? ORDER BY es.id DESC`).all(scopeCampus)
      : db.prepare(`SELECT es.*, c.name as campus_name FROM exam_sessions es LEFT JOIN campuses c ON c.id=es.campus_id ORDER BY es.id DESC`).all();
    return json(res,200,{sessions: rows});
  }
  if (pathname === '/api/admin/exams/sessions' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','EXAM_ADMIN']); if (!user) return;
    const { campus_id, term_code, name, exam_type, status } = await readBody(req);
    if(!term_code || !name) return json(res,400,{error:'term_code and name required'});
    const info = db.prepare('INSERT INTO exam_sessions(campus_id,term_code,name,exam_type,status) VALUES(?,?,?,?,?)').run(asInt(campus_id,null),String(term_code),String(name),String(exam_type||'endsem'),String(status||'scheduled'));
    audit(user.id,'CREATE','exam_session',info.lastInsertRowid,name);
    return json(res,201,{ok:true,id:info.lastInsertRowid});
  }
  if (pathname === '/api/student/exam-forms' && method === 'GET') {
    const user = requireAuth(req, res, ['STUDENT']); if (!user) return;
    const stu = db.prepare('SELECT id FROM students WHERE user_id=?').get(user.id);
    if(!stu) return json(res,404,{error:'Student profile not found'});
    const rows = db.prepare(`SELECT ef.*, es.name as session_name, es.term_code, es.exam_type, es.status as session_status FROM exam_forms ef JOIN exam_sessions es ON es.id=ef.exam_session_id WHERE ef.student_id=? ORDER BY ef.id DESC`).all(stu.id);
    return json(res,200,{forms:rows});
  }
  if (pathname === '/api/student/exam-forms' && method === 'POST') {
    const user = requireAuth(req, res, ['STUDENT']); if (!user) return;
    const { exam_session_id } = await readBody(req);
    const stu = db.prepare('SELECT id FROM students WHERE user_id=?').get(user.id);
    if(!stu) return json(res,404,{error:'Student profile not found'});
    const session = db.prepare('SELECT * FROM exam_sessions WHERE id=?').get(asInt(exam_session_id));
    if(!session) return json(res,404,{error:'Exam session not found'});
    try {
      const info = db.prepare('INSERT INTO exam_forms(exam_session_id,student_id,status) VALUES(?,?,?)').run(session.id, stu.id, 'submitted');
      audit(user.id,'SUBMIT','exam_form',info.lastInsertRowid,String(session.id));
      return json(res,201,{ok:true,id:info.lastInsertRowid});
    } catch(e) { return json(res,409,{error:'Exam form already submitted'}); }
  }
  if (pathname === '/api/admin/exams/forms' && method === 'GET') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','EXAM_ADMIN']); if (!user) return;
    const rows = db.prepare(`SELECT ef.*, s.roll_no, u.full_name as student_name, es.name as session_name, es.term_code FROM exam_forms ef JOIN students s ON s.id=ef.student_id JOIN users u ON u.id=s.user_id JOIN exam_sessions es ON es.id=ef.exam_session_id ORDER BY ef.id DESC LIMIT 200`).all();
    return json(res,200,{forms:rows});
  }
  if (pathname === '/api/admin/exams/forms/review' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','EXAM_ADMIN']); if (!user) return;
    const { form_id, status } = await readBody(req);
    const row = db.prepare(`SELECT ef.*, es.campus_id as session_campus_id FROM exam_forms ef JOIN exam_sessions es ON es.id=ef.exam_session_id WHERE ef.id=?`).get(asInt(form_id));
    if(!row) return json(res,404,{error:'Form not found'});
    if(row.session_campus_id && !userHasCampusAccess(user, row.session_campus_id)) return json(res,403,{error:'Forbidden: campus scope'});
    const st = String(status||'').toLowerCase();
    if(!['approved','rejected','submitted'].includes(st)) return json(res,400,{error:'Invalid status'});
    db.prepare('UPDATE exam_forms SET status=? WHERE id=?').run(st,row.id);
    audit(user.id,'REVIEW','exam_form',row.id,st);
    return json(res,200,{ok:true,status:st});
  }

  // B4: PLACEMENT ADMIN
  if (pathname === '/api/admin/placements/companies' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','PLACEMENT_ADMIN']); if (!user) return;
    const { name, sector, website } = await readBody(req);
    if(!name) return json(res,400,{error:'name required'});
    const info = db.prepare('INSERT INTO companies(name,sector) VALUES(?,?)').run(String(name),sector||null);
    audit(user.id,'CREATE','company',info.lastInsertRowid,name);
    return json(res,201,{ok:true,id:info.lastInsertRowid});
  }
  if (pathname === '/api/admin/placements/drives' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','PLACEMENT_ADMIN']); if (!user) return;
    const { company_id,title,role,ctc_lpa,eligible_program,drive_date,status } = await readBody(req);
    if(!company_id || !title) return json(res,400,{error:'company_id and title required'});
    const info = db.prepare('INSERT INTO placement_drives(company_id,title,role,ctc_lpa,eligible_program,drive_date,status) VALUES(?,?,?,?,?,?,?)')
      .run(asInt(company_id),String(title),role||null,ctc_lpa==null?null:Number(ctc_lpa),eligible_program||null,drive_date||null,String(status||'open'));
    audit(user.id,'CREATE','placement_drive',info.lastInsertRowid,title);
    return json(res,201,{ok:true,id:info.lastInsertRowid});
  }

  // B3: SERVICE REQUESTS
  if (pathname === '/api/student/requests' && method === 'GET') {
    const user = requireAuth(req, res, ['STUDENT']); if (!user) return;
    const rows = db.prepare('SELECT * FROM service_requests WHERE user_id=? ORDER BY id DESC').all(user.id);
    return json(res,200,{requests:rows});
  }
  if (pathname === '/api/student/requests' && method === 'POST') {
    const user = requireAuth(req, res, ['STUDENT']); if (!user) return;
    const { type, title, description } = await readBody(req);
    if(!type || !title) return json(res,400,{error:'type and title required'});
    const info = db.prepare('INSERT INTO service_requests(campus_id,user_id,type,title,description,status) VALUES(?,?,?,?,?,?)')
      .run(user.campus_id||null, user.id, String(type).slice(0,40), String(title).slice(0,120), String(description||'').slice(0,1000), 'open');
    audit(user.id,'CREATE','service_request',info.lastInsertRowid,type);
    return json(res,201,{ok:true,id:info.lastInsertRowid});
  }
  if (pathname === '/api/admin/requests' && method === 'GET') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','DEPT_ADMIN']); if (!user) return;
    const q=parseUrl(req).query; const campusId=asInt(q.campus_id,null);
    const scopeCampus = (['ADMIN','SUPER_ADMIN'].includes(user.role)) ? campusId : (user.campus_id || campusId);
    if (scopeCampus && !userHasCampusAccess(user, scopeCampus)) return json(res,403,{error:'Forbidden: campus scope'});
    const rows = scopeCampus
      ? db.prepare(`SELECT sr.*, u.full_name, u.email, c.name as campus_name FROM service_requests sr JOIN users u ON u.id=sr.user_id LEFT JOIN campuses c ON c.id=sr.campus_id WHERE sr.campus_id=? ORDER BY sr.id DESC LIMIT 200`).all(scopeCampus)
      : db.prepare(`SELECT sr.*, u.full_name, u.email, c.name as campus_name FROM service_requests sr JOIN users u ON u.id=sr.user_id LEFT JOIN campuses c ON c.id=sr.campus_id ORDER BY sr.id DESC LIMIT 200`).all();
    return json(res,200,{requests:rows});
  }
  if (pathname === '/api/admin/requests/update' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','DEPT_ADMIN']); if (!user) return;
    const { request_id, status } = await readBody(req);
    const row = db.prepare('SELECT * FROM service_requests WHERE id=?').get(asInt(request_id));
    if(!row) return json(res,404,{error:'Request not found'});
    if(row.campus_id && !userHasCampusAccess(user,row.campus_id)) return json(res,403,{error:'Forbidden: campus scope'});
    const st = String(status||'').toLowerCase();
    if(!['open','in_progress','resolved','closed','rejected'].includes(st)) return json(res,400,{error:'Invalid status'});
    db.prepare("UPDATE service_requests SET status=?, updated_at=datetime('now') WHERE id=?").run(st, row.id);
    audit(user.id,'UPDATE','service_request',row.id,st);
    return json(res,200,{ok:true});
  }

  // B3: HOSTEL/LIBRARY BASICS
  if (pathname === '/api/admin/hostels' && method === 'GET') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN']); if (!user) return;
    return json(res,200,{hostels: db.prepare('SELECT h.*, c.name as campus_name FROM hostels h LEFT JOIN campuses c ON c.id=h.campus_id ORDER BY h.id').all()});
  }
  if (pathname === '/api/admin/hostels' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN']); if (!user) return;
    const { name,type,capacity,campus_id } = await readBody(req);
    if(!name) return json(res,400,{error:'name required'});
    const info = db.prepare('INSERT INTO hostels(name,type,capacity,campus_id) VALUES(?,?,?,?)').run(String(name),String(type||'mixed'),asInt(capacity,100),asInt(campus_id,user.campus_id||null));
    audit(user.id,'CREATE','hostel',info.lastInsertRowid,name);
    return json(res,201,{ok:true,id:info.lastInsertRowid});
  }
  if (pathname === '/api/admin/library/books' && method === 'GET') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','LIBRARIAN']); if (!user) return;
    return json(res,200,{books: db.prepare('SELECT * FROM books ORDER BY id DESC LIMIT 200').all()});
  }
  if (pathname === '/api/admin/library/books' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','LIBRARIAN']); if (!user) return;
    const { isbn,title,author,copies_total } = await readBody(req);
    if(!title) return json(res,400,{error:'title required'});
    const total = asInt(copies_total,1) || 1;
    const info = db.prepare('INSERT INTO books(isbn,title,author,copies_total,copies_available) VALUES(?,?,?,?,?)').run(isbn||null,String(title),author||null,total,total);
    audit(user.id,'CREATE','book',info.lastInsertRowid,title);
    return json(res,201,{ok:true,id:info.lastInsertRowid});
  }
  if (pathname === '/api/admin/library/issue' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','LIBRARIAN']); if (!user) return;
    const { book_id, student_id, due_at } = await readBody(req);
    const book = db.prepare('SELECT * FROM books WHERE id=?').get(asInt(book_id));
    if(!book || book.copies_available < 1) return json(res,400,{error:'Book unavailable'});
    const stu = db.prepare('SELECT id FROM students WHERE id=?').get(asInt(student_id));
    if(!stu) return json(res,404,{error:'Student not found'});
    db.prepare('INSERT INTO library_loans(book_id,student_id,due_at,status) VALUES(?,?,?,?)').run(book.id, stu.id, due_at||null, 'issued');
    db.prepare('UPDATE books SET copies_available=copies_available-1 WHERE id=?').run(book.id);
    audit(user.id,'ISSUE_BOOK','library_loan',book.id,`student=${stu.id}`);
    return json(res,201,{ok:true});
  }
  if (pathname === '/api/admin/library/return' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','LIBRARIAN']); if (!user) return;
    const { loan_id } = await readBody(req);
    const loan = db.prepare('SELECT * FROM library_loans WHERE id=?').get(asInt(loan_id));
    if(!loan) return json(res,404,{error:'Loan not found'});
    if(loan.status === 'returned') return json(res,400,{error:'Already returned'});
    db.prepare("UPDATE library_loans SET status='returned', returned_at=datetime('now') WHERE id=?").run(loan.id);
    db.prepare('UPDATE books SET copies_available=copies_available+1 WHERE id=?').run(loan.book_id);
    audit(user.id,'RETURN_BOOK','library_loan',loan.id,String(loan.book_id));
    return json(res,200,{ok:true});
  }
  if (pathname === '/api/admin/hostel-allocations' && method === 'POST') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN']); if (!user) return;
    const { student_id, hostel_id, room_no } = await readBody(req);
    const stu = db.prepare('SELECT id,campus_id FROM students WHERE id=?').get(asInt(student_id));
    const hostel = db.prepare('SELECT * FROM hostels WHERE id=?').get(asInt(hostel_id));
    if(!stu || !hostel) return json(res,404,{error:'Student or hostel not found'});
    if(hostel.campus_id && !userHasCampusAccess(user, hostel.campus_id)) return json(res,403,{error:'Forbidden: campus scope'});
    const info = db.prepare('INSERT INTO hostel_allocations(student_id,hostel_id,room_no,status) VALUES(?,?,?,?)').run(stu.id, hostel.id, String(room_no||''), 'active');
    audit(user.id,'ALLOCATE_HOSTEL','hostel_allocation',info.lastInsertRowid,String(hostel_id));
    return json(res,201,{ok:true,id:info.lastInsertRowid});
  }
  if (pathname === '/api/admin/hostel-allocations' && method === 'GET') {
    const user = requireAuth(req, res, ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN']); if (!user) return;
    const rows = db.prepare(`SELECT ha.*, s.roll_no, u.full_name as student_name, h.name as hostel_name FROM hostel_allocations ha JOIN students s ON s.id=ha.student_id JOIN users u ON u.id=s.user_id JOIN hostels h ON h.id=ha.hostel_id ORDER BY ha.id DESC LIMIT 200`).all();
    return json(res,200,{allocations:rows});
  }

  // B2: offerings open for registration
  if (pathname === '/api/student/offerings' && method === 'GET') {
    const user = requireAuth(req, res, ['STUDENT']); if (!user) return;
    const q=parseUrl(req).query;
    const term = q.term ? String(q.term) : null;
    const rows = term
      ? db.prepare(`SELECT o.*, c.code,c.title,c.credits, u.full_name as faculty_name, d.name as department_name FROM course_offerings o JOIN courses c ON c.id=o.course_id LEFT JOIN faculty f ON f.id=o.faculty_id LEFT JOIN users u ON u.id=f.user_id LEFT JOIN departments d ON d.id=c.department_id WHERE o.term=? ORDER BY c.code`).all(term)
      : db.prepare(`SELECT o.*, c.code,c.title,c.credits, u.full_name as faculty_name, d.name as department_name FROM course_offerings o JOIN courses c ON c.id=o.course_id LEFT JOIN faculty f ON f.id=o.faculty_id LEFT JOIN users u ON u.id=f.user_id LEFT JOIN departments d ON d.id=c.department_id ORDER BY o.term DESC,c.code`).all();
    return json(res,200,{offerings:rows});
  }

  // STUDENT REGISTRATION (Phase 1B)
  if (pathname === '/api/student/register' && method === 'POST') {
    const user = requireAuth(req, res, ['STUDENT']); if (!user) return;
    const { offering_id } = await readBody(req);
    const stu = db.prepare('SELECT id,campus_id FROM students WHERE user_id=?').get(user.id);
    if(!stu) return json(res,404,{error:'Student profile not found'});
    const off = db.prepare('SELECT * FROM course_offerings WHERE id=?').get(asInt(offering_id));
    if(!off) return json(res,404,{error:'Offering not found'});
    const term = db.prepare('SELECT * FROM academic_terms WHERE code=?').get(off.term);
    if (term && term.status !== 'active') return json(res,409,{error:`Registration closed for term ${off.term} (status: ${term.status})`});
    const anyWin = db.prepare(`SELECT COUNT(*) c FROM registration_windows WHERE term_code=?`).get(off.term).c;
    if (anyWin > 0) {
      const win = db.prepare(`SELECT * FROM registration_windows WHERE term_code=? AND status='open' AND (campus_id IS NULL OR campus_id=?) ORDER BY id DESC LIMIT 1`).get(off.term, stu.campus_id || null);
      if (!win) return json(res,409,{error:'Registration window is closed for this term/campus'});
    }
    const count = db.prepare("SELECT COUNT(*) c FROM enrollments WHERE offering_id=? AND status='enrolled'").get(off.id).c;
    if (count >= (off.capacity || 60)) return json(res,409,{error:'Offering capacity full'});
    const my = db.prepare(`SELECT o.* FROM enrollments e JOIN course_offerings o ON o.id=e.offering_id WHERE e.student_id=? AND e.status='enrolled'`).all(stu.id);
    // DSA: interval overlap conflict
    const existing = db.prepare("SELECT id FROM enrollments WHERE student_id=? AND offering_id=? AND status='enrolled'").get(stu.id, off.id);
    if (existing) return json(res,409,{error:'Already enrolled in this offering'});
    const conflict = my.find(o => o.id !== off.id && hasTimeConflict([o], off));
    if (conflict) return json(res,409,{error:'Timetable conflict with existing enrollment', conflict:{offering_id:conflict.id}});
    try {
      const info = db.prepare('INSERT INTO enrollments(student_id,offering_id,status) VALUES(?,?,?)').run(stu.id, off.id, 'enrolled');
      audit(user.id,'REGISTER','enrollment',info.lastInsertRowid,`offering=${off.id}`);
      return json(res,201,{ok:true,id:info.lastInsertRowid});
    } catch(e) { return json(res,400,{error:'Already enrolled or invalid'}); }
  }

  // --- NextGen config engines (data-driven, admin protected) ---
  if (pathname === '/api/admin/org-model' && method === 'GET') {
    const user=requireAuth(req,res,['ADMIN','SUPER_ADMIN']); if(!user) return;
    return json(res,200,{
      organizations: db.prepare('SELECT * FROM organizations ORDER BY id DESC').all(),
      groups: db.prepare('SELECT * FROM org_groups ORDER BY id DESC').all(),
      business_units: db.prepare('SELECT * FROM business_units ORDER BY id DESC').all(),
      divisions: db.prepare('SELECT * FROM divisions ORDER BY id DESC').all(),
      teams: db.prepare('SELECT * FROM teams ORDER BY id DESC').all(),
    });
  }
  if (pathname === '/api/admin/org-model/organization' && method === 'POST') {
    const user=requireAuth(req,res,['ADMIN','SUPER_ADMIN']); if(!user) return;
    const b=await readBody(req); const info=db.prepare('INSERT INTO organizations(code,name,type,active) VALUES(?,?,?,1)').run(safeStr(b.code,40),safeStr(b.name,120),safeStr(b.type||'university',40));
    audit(user.id,'CREATE','organization',info.lastInsertRowid,null); return json(res,201,{ok:true,id:info.lastInsertRowid});
  }
  if (pathname === '/api/admin/workflows' && method === 'GET') {
    const user=requireAuth(req,res,['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN']); if(!user) return;
    return json(res,200,{workflows: db.prepare('SELECT * FROM workflows ORDER BY id DESC').all(), steps: db.prepare('SELECT * FROM workflow_steps ORDER BY workflow_id, step_order').all()});
  }
  if (pathname === '/api/admin/workflows' && method === 'POST') {
    const user=requireAuth(req,res,['ADMIN','SUPER_ADMIN']); if(!user) return;
    const b=await readBody(req); const info=db.prepare('INSERT INTO workflows(code,name,entity_type,active) VALUES(?,?,?,1)').run(safeStr(b.code,60),safeStr(b.name,120),safeStr(b.entity_type,60));
    audit(user.id,'CREATE','workflow',info.lastInsertRowid,null); return json(res,201,{ok:true,id:info.lastInsertRowid});
  }
  if (pathname === '/api/admin/workflows/steps' && method === 'POST') {
    const user=requireAuth(req,res,['ADMIN','SUPER_ADMIN']); if(!user) return;
    const b=await readBody(req); const info=db.prepare('INSERT INTO workflow_steps(workflow_id,step_order,name,role_name,active) VALUES(?,?,?,?,1)').run(asInt(b.workflow_id),asInt(b.step_order,1),safeStr(b.name,120),safeStr(b.role_name,60));
    audit(user.id,'CREATE','workflow_step',info.lastInsertRowid,null); return json(res,201,{ok:true,id:info.lastInsertRowid});
  }
  if (pathname === '/api/admin/forms' && method === 'GET') {
    const user=requireAuth(req,res,['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN']); if(!user) return;
    return json(res,200,{forms: db.prepare('SELECT * FROM forms ORDER BY id DESC').all(), fields: db.prepare('SELECT * FROM form_fields ORDER BY form_id,id').all()});
  }
  if (pathname === '/api/admin/forms' && method === 'POST') {
    const user=requireAuth(req,res,['ADMIN','SUPER_ADMIN']); if(!user) return;
    const b=await readBody(req); const info=db.prepare('INSERT INTO forms(code,name,entity_type,active) VALUES(?,?,?,1)').run(safeStr(b.code,60),safeStr(b.name,120),safeStr(b.entity_type,60));
    audit(user.id,'CREATE','form',info.lastInsertRowid,null); return json(res,201,{ok:true,id:info.lastInsertRowid});
  }
  if (pathname === '/api/admin/forms/fields' && method === 'POST') {
    const user=requireAuth(req,res,['ADMIN','SUPER_ADMIN']); if(!user) return;
    const b=await readBody(req); const info=db.prepare('INSERT INTO form_fields(form_id,field_key,label,field_type,required,config_json) VALUES(?,?,?,?,?,?)').run(asInt(b.form_id),safeStr(b.field_key,60),safeStr(b.label,120),safeStr(b.field_type||'text',40),b.required?1:0,safeStr(b.config_json||'{}',2000));
    audit(user.id,'CREATE','form_field',info.lastInsertRowid,null); return json(res,201,{ok:true,id:info.lastInsertRowid});
  }
  if (pathname === '/api/admin/reports' && method === 'GET') {
    const user=requireAuth(req,res,['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN']); if(!user) return;
    return json(res,200,{reports: db.prepare('SELECT * FROM reports ORDER BY id DESC').all(), widgets: db.prepare('SELECT * FROM report_widgets ORDER BY report_id,id').all()});
  }
  if (pathname === '/api/admin/reports' && method === 'POST') {
    const user=requireAuth(req,res,['ADMIN','SUPER_ADMIN']); if(!user) return;
    const b=await readBody(req); const info=db.prepare('INSERT INTO reports(code,name,dataset,config_json,active) VALUES(?,?,?,?,1)').run(safeStr(b.code,60),safeStr(b.name,120),safeStr(b.dataset,120),safeStr(b.config_json||'{}',2000));
    audit(user.id,'CREATE','report',info.lastInsertRowid,null); return json(res,201,{ok:true,id:info.lastInsertRowid});
  }

  // --- Blueprint domains (HR/Inventory/Research/Alumni) - minimal protected CRUD ---
  if (pathname === '/api/admin/hr' && method === 'GET') {
    const user=requireAuth(req,res,['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN']); if(!user) return;
    const campusId=getCampusFilter(req,user); if(campusId && !userHasCampusAccess(user,campusId)) return json(res,403,{error:'Forbidden: campus scope'});
    const rows = campusId ? db.prepare('SELECT * FROM hr_employees WHERE campus_id=? ORDER BY id DESC LIMIT 500').all(campusId) : db.prepare('SELECT * FROM hr_employees ORDER BY id DESC LIMIT 500').all();
    return json(res,200,{employees:rows});
  }
  if (pathname === '/api/admin/hr' && method === 'POST') {
    const user=requireAuth(req,res,['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN']); if(!user) return;
    const b=await readBody(req); const campusId=asInt(b.campus_id, user.campus_id);
    if(campusId && !userHasCampusAccess(user,campusId)) return json(res,403,{error:'Forbidden: campus scope'});
    const info=db.prepare('INSERT INTO hr_employees(campus_id,employee_code,designation,department_name,status) VALUES(?,?,?,?,?)').run(campusId,safeStr(b.employee_code,40),safeStr(b.designation,80),safeStr(b.department_name,120),safeStr(b.status||'active',20));
    audit(user.id,'CREATE','hr_employee',info.lastInsertRowid,null); return json(res,201,{ok:true,id:info.lastInsertRowid});
  }
  if (pathname === '/api/admin/inventory' && method === 'GET') {
    const user=requireAuth(req,res,['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN']); if(!user) return;
    const campusId=getCampusFilter(req,user); if(campusId && !userHasCampusAccess(user,campusId)) return json(res,403,{error:'Forbidden: campus scope'});
    const rows = campusId ? db.prepare('SELECT * FROM inventory_items WHERE campus_id=? ORDER BY id DESC LIMIT 500').all(campusId) : db.prepare('SELECT * FROM inventory_items ORDER BY id DESC LIMIT 500').all();
    return json(res,200,{items:rows});
  }
  if (pathname === '/api/admin/inventory' && method === 'POST') {
    const user=requireAuth(req,res,['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN']); if(!user) return;
    const b=await readBody(req); const campusId=asInt(b.campus_id, user.campus_id);
    if(campusId && !userHasCampusAccess(user,campusId)) return json(res,403,{error:'Forbidden: campus scope'});
    const info=db.prepare('INSERT INTO inventory_items(campus_id,name,category,qty,location,status) VALUES(?,?,?,?,?,?)').run(campusId,safeStr(b.name,120),safeStr(b.category,80),asInt(b.qty,0),safeStr(b.location,120),safeStr(b.status||'active',20));
    audit(user.id,'CREATE','inventory_item',info.lastInsertRowid,null); return json(res,201,{ok:true,id:info.lastInsertRowid});
  }
  if (pathname === '/api/admin/research' && method === 'GET') {
    const user=requireAuth(req,res,['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN']); if(!user) return;
    const campusId=getCampusFilter(req,user); if(campusId && !userHasCampusAccess(user,campusId)) return json(res,403,{error:'Forbidden: campus scope'});
    const rows = campusId ? db.prepare('SELECT * FROM research_projects WHERE campus_id=? ORDER BY id DESC LIMIT 500').all(campusId) : db.prepare('SELECT * FROM research_projects ORDER BY id DESC LIMIT 500').all();
    return json(res,200,{projects:rows});
  }
  if (pathname === '/api/admin/research' && method === 'POST') {
    const user=requireAuth(req,res,['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN']); if(!user) return;
    const b=await readBody(req); const campusId=asInt(b.campus_id, user.campus_id);
    if(campusId && !userHasCampusAccess(user,campusId)) return json(res,403,{error:'Forbidden: campus scope'});
    const info=db.prepare('INSERT INTO research_projects(campus_id,title,pi_name,funding_agency,status) VALUES(?,?,?,?,?)').run(campusId,safeStr(b.title,200),safeStr(b.pi_name,120),safeStr(b.funding_agency,120),safeStr(b.status||'active',20));
    audit(user.id,'CREATE','research_project',info.lastInsertRowid,null); return json(res,201,{ok:true,id:info.lastInsertRowid});
  }
  if (pathname === '/api/admin/alumni' && method === 'GET') {
    const user=requireAuth(req,res,['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN']); if(!user) return;
    const campusId=getCampusFilter(req,user); if(campusId && !userHasCampusAccess(user,campusId)) return json(res,403,{error:'Forbidden: campus scope'});
    const rows = campusId ? db.prepare('SELECT * FROM alumni WHERE campus_id=? ORDER BY id DESC LIMIT 500').all(campusId) : db.prepare('SELECT * FROM alumni ORDER BY id DESC LIMIT 500').all();
    return json(res,200,{alumni:rows});
  }
  if (pathname === '/api/admin/alumni' && method === 'POST') {
    const user=requireAuth(req,res,['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN']); if(!user) return;
    const b=await readBody(req); const campusId=asInt(b.campus_id, user.campus_id);
    if(campusId && !userHasCampusAccess(user,campusId)) return json(res,403,{error:'Forbidden: campus scope'});
    const info=db.prepare('INSERT INTO alumni(campus_id,name,batch_year,program,email,current_org,status) VALUES(?,?,?,?,?,?,?)').run(campusId,safeStr(b.name,120),asInt(b.batch_year,null),safeStr(b.program,120),safeStr(b.email,120),safeStr(b.current_org,160),safeStr(b.status||'active',20));
    audit(user.id,'CREATE','alumni',info.lastInsertRowid,null); return json(res,201,{ok:true,id:info.lastInsertRowid});
  }

  // --- Profile / receipts / reports (portal completion) ---
  if (pathname === '/api/student/profile' && method === 'GET') {
    const user = requireAuth(req,res,['STUDENT']); if(!user) return;
    const row = db.prepare(`SELECT s.*, p.name as program_name, d.name as department_name FROM students s LEFT JOIN programs p ON p.id=s.program_id LEFT JOIN departments d ON d.id=s.department_id WHERE s.user_id=?`).get(user.id);
    return json(res,200,{profile: row||null, user});
  }
  if (pathname === '/api/student/profile' && method === 'PUT') {
    const user = requireAuth(req,res,['STUDENT']); if(!user) return;
    const body = await readBody(req);
    const phone = safeStr(body.phone, 30);
    const addr = safeStr(body.address, 300);
    db.prepare(`UPDATE students SET address=COALESCE(?,address) WHERE user_id=?`).run(addr||null, user.id);
    db.prepare(`UPDATE users SET updated_at=datetime('now') WHERE id=?`).run(user.id);
    audit(user.id,'UPDATE_PROFILE','student',user.id,null);
    return json(res,200,{ok:true});
  }
  if (pathname === '/api/student/receipts' && method === 'GET') {
    const user = requireAuth(req,res,['STUDENT']); if(!user) return;
    const stu = db.prepare('SELECT * FROM students WHERE user_id=?').get(user.id);
    if(!stu) return json(res,404,{error:'Student profile not found'});
    const rows = db.prepare(`SELECT p.*, i.term, i.amount_due as invoice_total, i.status as invoice_status
      FROM payments p JOIN fee_invoices i ON i.id=p.invoice_id WHERE i.student_id=? ORDER BY p.paid_at DESC`).all(stu.id);
    return json(res,200,{receipts: rows.map(r=>({ ...r, invoice_no: r.invoice_no || ('INV-'+r.invoice_id) }))});
  }
  if (pathname === '/api/admin/reports/summary' && method === 'GET') {
    const user = requireAuth(req,res,['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','ACCOUNTS_ADMIN','EXAM_ADMIN','ADMISSION_ADMIN','ACADEMIC_ADMIN']); if(!user) return;
    const campusId = getCampusFilter(req, user);
    if (campusId && !userHasCampusAccess(user,campusId)) return json(res,403,{error:'Forbidden: campus scope'});
    const w = campusId ? 'WHERE campus_id=?' : '';
    const p = campusId ? [campusId] : [];
    const students = db.prepare(`SELECT COUNT(*) c FROM students ${w}`).get(...p).c;
    const invoices = db.prepare(`SELECT COUNT(*) c FROM fee_invoices ${w}`).get(...p).c;
    const paid = db.prepare(`SELECT COALESCE(SUM(p.amount),0) s FROM payments p JOIN fee_invoices i ON i.id=p.invoice_id ${campusId?'WHERE i.campus_id=?':''}`).get(...p).s;
    const openGrievances = db.prepare(`SELECT COUNT(*) c FROM grievances ${campusId?"WHERE campus_id=? AND status!='closed'":"WHERE status!='closed'"}`).get(...p).c;
    const applications = db.prepare(`SELECT COUNT(*) c FROM admission_applications ${w}`).get(...p).c;
    return json(res,200,{summary:{students,invoices,paid,openGrievances,applications,campusId:campusId||null}});
  }
  if (pathname === '/api/admin/exam-marks' && method === 'GET') {
    const user = requireAuth(req,res,['ADMIN','SUPER_ADMIN','FACULTY','EXAM_ADMIN','ACADEMIC_ADMIN']); if(!user) return;
    const offeringId = asInt(parseUrl(req).query.offering_id,null);
    if(!offeringId) return json(res,400,{error:'offering_id required'});
    const rows = db.prepare(`SELECT a.*, e.student_id, s.roll_no, u.full_name FROM assessments a JOIN enrollments e ON e.id=a.enrollment_id JOIN students s ON s.id=e.student_id JOIN users u ON u.id=s.user_id WHERE e.offering_id=? ORDER BY a.id DESC LIMIT 500`).all(offeringId);
    return json(res,200,{marks:rows});
  }

  return json(res, 404, { error: 'Not found' });
}

if (IS_PROD && (!process.env.SESSION_SECRET || SESSION_SECRET === 'dev-secret-change-me')) {
  console.error('[FATAL] SESSION_SECRET must be set in production.');
  process.exit(1);
}
const server = http.createServer(async (req, res) => {
  req.setTimeout(30000, ()=>{ try{ res.writeHead(408, {'Content-Type':'application/json'}); res.end(JSON.stringify({error:'Request timeout'})); }catch{} });
  const parsed = parseUrl(req);
  const pathname = parsed.pathname;
  try {
    if (pathname.startsWith('/api/')) {
      return await handleApi(req, res, pathname);
    }
    const served = serveStatic(req, res, pathname);
    if (served === null) return json(res, 404, { error: 'Not found' });
  } catch (err) {
    console.error(err);
    const msg = process.env.NODE_ENV === 'production' ? 'Internal server error' : String(err.message || err);
    return json(res, 500, { error: 'Internal server error', detail: msg });
  }
});

server.listen(PORT, () => {
  console.log(`BIT Unified Portal running at http://localhost:${PORT}`);
  const seedDemo = String(process.env.SEED_DEMO ?? (process.env.NODE_ENV === 'production' ? 'false' : 'true')).toLowerCase() !== 'false';
  if (seedDemo && process.env.NODE_ENV !== 'production') {
    console.log('Demo logins (dev only): admin@bitmesra.ac.in / Admin@123 | skumar@bitmesra.ac.in / Faculty@123 | btech10001.24@bitmesra.ac.in / Student@123');
  } else {
    console.log('Demo seed/logins disabled (SEED_DEMO=false or production).');
  }
});

function shutdown(signal){
  console.log(`[INFO] ${signal} received, shutting down...`);
  server.close(() => {
    try { getDb().close(); } catch {}
    process.exit(0);
  });
  setTimeout(()=>process.exit(1), 10000).unref();
}
process.on('SIGTERM', ()=>shutdown('SIGTERM'));
process.on('SIGINT', ()=>shutdown('SIGINT'));
