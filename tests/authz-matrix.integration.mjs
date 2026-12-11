import test from 'node:test';
import assert from 'node:assert/strict';

const base = 'http://localhost:3000';
async function req(path, opts={}, cookie='', csrf=''){
  const headers = { 'Content-Type':'application/json', ...(cookie?{Cookie:cookie}:{}), ...(opts.headers||{}) };
  if (csrf && opts.method && opts.method !== 'GET') headers['x-csrf-token']=csrf;
  const res = await fetch(base+path, { ...opts, headers });
  const text = await res.text();
  let data; try{ data=JSON.parse(text);}catch{ data=text; }
  const raw = res.headers.get('set-cookie');
  let cookieOut = cookie;
  if (raw) {
    const parts = raw.split(/,(?=[^;]+=[^;]+)/g).map(x=>x.split(';')[0].trim()).filter(Boolean);
    const sid = parts.find(p=>p.startsWith('sid='));
    cookieOut = sid || parts[0] || cookie;
  }
  return {res,data,cookie:cookieOut,csrf};
}
async function login(email,password){
  const r = await req('/api/auth/login',{method:'POST',body:JSON.stringify({email,password})});
  r.csrf = r.data?.csrfToken || '';
  return r;
}

test('IDOR/authz matrix (requires running server)', async (t) => {
  // quick reachability check
  let up=false; try{ const h=await fetch(base+'/api/health'); up=h.ok; }catch{}
  if(!up){ t.skip('server not running'); return; }
  const student = await login('btech10001.24@bitmesra.ac.in','Student@123');
  const faculty = await login('skumar@bitmesra.ac.in','Faculty@123');
  const admin = await login('admin@bitmesra.ac.in','Admin@123');
  assert.equal(student.res.status,200);
  assert.equal(faculty.res.status,200);
  assert.equal(admin.res.status,200);

  const s=student.cookie, sc=student.csrf;
  const f=faculty.cookie, fc=faculty.csrf;
  const a=admin.cookie, ac=admin.csrf;

  // student cannot access admin/faculty endpoints
  for (const p of ['/api/admin/summary','/api/admin/users','/api/admin/reports/summary','/api/admin/audit']){
    const r=await req(p,{},s,sc); assert.equal(r.res.status,403,`student should be forbidden ${p}`);
  }
  const fr = await req('/api/faculty/offerings',{},s,sc); assert.equal(fr.res.status,403);
  // faculty cannot access admin/student-only endpoints
  for (const p of ['/api/admin/summary','/api/admin/users']){
    const r=await req(p,{},f,fc); assert.equal(r.res.status,403,`faculty should be forbidden ${p}`);
  }
  const sr = await req('/api/student/me',{},f,fc); assert.equal(sr.res.status,403);
  // unauthenticated blocked
  for (const p of ['/api/student/me','/api/admin/summary','/api/faculty/offerings','/api/auth/change-password']){
    const r=await req(p,{},'',''); assert.equal(r.res.status,401,`unauth should be 401 ${p}`);
  }
  // admin can access admin
  const ar = await req('/api/admin/summary',{},a,ac); assert.equal(ar.res.status,200);
  // student can access own data
  const me = await req('/api/student/me',{},s,sc); assert.equal(me.res.status,200);
});
