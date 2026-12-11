// Smoke test for BIT Unified Portal (starts server if needed)
import { spawn } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';

const base = 'http://localhost:3000';
let pass=0, fail=0;
let startedServer = null;
function ok(name, cond, extra=''){ if(cond){ console.log('PASS', name); pass++; } else { console.log('FAIL', name, extra); fail++; } }

async function ensureServer(){
  try { const r = await fetch(base + '/api/health'); if(r.ok) return; } catch {}
  startedServer = spawn(process.execPath, ['src/server.js'], { cwd: process.cwd(), stdio: 'ignore', env: { ...process.env, NODE_ENV: 'test', SEED_DEMO: 'true', SESSION_SECRET: 'ci-test-secret-1234567890' } });
  for (let i=0;i<30;i++){ try { const r = await fetch(base + '/api/health'); if(r.ok) return; } catch {} await wait(500); }
  throw new Error('Server did not start for smoke test');
}
async function stopServer(){ try { startedServer && startedServer.kill(); } catch {} }

async function req(path, opts={}, cookie='', csrf=''){
  const headers = { 'Content-Type':'application/json', ...(cookie?{Cookie:cookie}:{}), ...(opts.headers||{}) };
  if (csrf && opts.method && opts.method !== 'GET') headers['x-csrf-token']=csrf;
  const res = await fetch(base+path, { ...opts, headers });
  const text = await res.text();
  let data; try{ data=JSON.parse(text);}catch{ data=text; }
  const raw = res.headers.get('set-cookie');
  let cookieOut = cookie;
  if (raw) {
    // prefer DB session cookie (sid), then legacy session
    const parts = raw.split(/,(?=[^;]+=[^;]+)/g).map(x=>x.split(';')[0].trim()).filter(Boolean);
    const sid = parts.find(p=>p.startsWith('sid='));
    const session = parts.find(p=>p.startsWith('session='));
    cookieOut = sid || session || parts[0] || cookie;
  }
  return {res, data, cookie: cookieOut, csrf};
}
async function login(email,password){
  const r = await req('/api/auth/login',{method:'POST',body:JSON.stringify({email,password})});
  r.csrf = r.data?.csrfToken || r.csrf || '';
  return r;
}

async function main(){
  await ensureServer();
  // public
  let r = await req('/api/public/stats');
  ok('public stats', r.res.status===200 && r.data.stats.students>=3);
  r = await req('/api/public/search?q=CS');
  ok('search trie prefix', r.res.status===200 && r.data.strategy==='trie-prefix' && r.data.results.length>0);
  r = await req('/api/public/notices');
  ok('public notices', r.res.status===200 && r.data.notices.length>=4);

  // bad login
  r = await login('admin@bitmesra.ac.in','wrong');
  ok('bad login rejected', r.res.status===401);

  // student
  const s = await login('btech10001.24@bitmesra.ac.in','Student@123');
  ok('student login', s.res.status===200 && s.data.user.role==='STUDENT', JSON.stringify(s.data));
  const sc = s.cookie; const scs = s.csrf;
  r = await req('/api/student/me',{},sc,scs); ok('student profile', r.res.status===200 && r.data.profile.roll_no==='BTECH/10001/24');
  r = await req('/api/student/attendance',{},sc,scs); ok('student attendance', r.res.status===200 && Array.isArray(r.data.attendance));
  r = await req('/api/student/results',{},sc,scs); ok('student results', r.res.status===200 && r.data.results.length>0);
  r = await req('/api/student/fees',{},sc,scs); ok('student fees', r.res.status===200 && r.data.invoices.length>0);
  r = await req('/api/student/grievances',{method:'POST',body:JSON.stringify({subject:'Test issue',description:'Test desc',category:'erp'})},sc,scs);
  ok('student create grievance', r.res.status===201, JSON.stringify(r.data));
  r = await req('/api/admin/summary',{},sc,scs); ok('student blocked from admin', r.res.status===403);

  // faculty
  const f = await login('skumar@bitmesra.ac.in','Faculty@123');
  ok('faculty login', f.res.status===200 && f.data.user.role==='FACULTY');
  const fc=f.cookie; const fcs=f.csrf;
  r = await req('/api/faculty/offerings',{},fc,fcs); ok('faculty offerings', r.res.status===200 && r.data.offerings.length>0);
  const offId = r.data.offerings[0].id;
  r = await req(`/api/faculty/offering/${offId}/students`,{},fc,fcs); ok('faculty offering students', r.res.status===200 && r.data.students.length>0);
  const enrollId = r.data.students[0].enrollment_id;
  r = await req('/api/faculty/attendance',{method:'POST',body:JSON.stringify({enrollment_id:enrollId,att_date:'2026-08-24',status:'present'})},fc,fcs);
  ok('faculty mark attendance', r.res.status===200, JSON.stringify(r.data));
  // IDOR: try to mark attendance for an enrollment not owned (use fake id 99999)
  r = await req('/api/faculty/attendance',{method:'POST',body:JSON.stringify({enrollment_id:99999,att_date:'2026-08-24',status:'present'})},fc,fcs);
  ok('faculty IDOR blocked', r.res.status===403, JSON.stringify(r.data));
  r = await req('/api/faculty/assessment',{method:'POST',body:JSON.stringify({enrollment_id:enrollId,component:'quiz',marks_obtained:9,max_marks:10,grade:'A'})},fc,fcs);
  ok('faculty add assessment', r.res.status===201, JSON.stringify(r.data));
  r = await req('/api/faculty/assessment',{method:'POST',body:JSON.stringify({enrollment_id:enrollId,component:'quiz',marks_obtained:99,max_marks:10,grade:'X'})},fc,fcs);
  ok('invalid marks rejected', r.res.status===400);

  // admin
  const a = await login('admin@bitmesra.ac.in','Admin@123');
  ok('admin login', a.res.status===200 && a.data.user.role==='ADMIN');
  const ac=a.cookie; const acs=a.csrf;
  r = await req('/api/admin/summary',{},ac,acs); ok('admin summary', r.res.status===200 && r.data.summary.users>=5);
  r = await req('/api/admin/users',{},ac,acs); ok('admin users', r.res.status===200 && r.data.users.length>=5);
  r = await req('/api/admin/grievances',{},ac,acs); ok('admin grievances queue', r.res.status===200 && r.data.grievances.length>=1);
  const gid = r.data.grievances[0].id;
  r = await req(`/api/admin/grievances/${gid}/action`,{method:'POST',body:JSON.stringify({action_note:'Resolved in test',new_status:'resolved',priority:2})},ac,acs);
  ok('admin grievance action', r.res.status===200);
  r = await req('/api/admin/notices',{method:'POST',body:JSON.stringify({title:'Urgent exam deadline',body:'Last date for exam form is tomorrow.'})},ac,acs);
  ok('admin notice auto-classify', r.res.status===201 && r.data.auto && r.data.auto.category==='exam' && r.data.auto.priority==='high', JSON.stringify(r.data));
  r = await req('/api/admin/payments',{},ac,acs); ok('admin payments', r.res.status===200);

  // ai
  r = await req('/api/ai/chat',{method:'POST',body:JSON.stringify({message:'How do I check my attendance?'})});
  ok('ai chat attendance', r.res.status===200 && r.data.answer.toLowerCase().includes('attendance'));

  // Phase 1B masters
  r = await req('/api/admin/campuses',{},ac,acs); ok('admin campuses', r.res.status===200 && r.data.campuses.length>=7);
  r = await req('/api/admin/terms',{},ac,acs); ok('admin terms', r.res.status===200 && r.data.terms.length>=2);
  r = await req('/api/admin/departments',{method:'POST',body:JSON.stringify({code:'MATH',name:'Mathematics Dept',description:'Math',campus_id:1})},ac,acs);
  ok('admin create department (or duplicate handled)', r.res.status===201 || r.res.status===400);
  r = await req('/api/admin/courses',{},ac,acs); ok('admin courses', r.res.status===200 && r.data.courses.length>=4);
  r = await req('/api/admin/offerings',{},ac,acs); ok('admin offerings', r.res.status===200 && r.data.offerings.length>=4);

  // B1: scoped masters + import
  r = await req('/api/admin/departments?campus_id=1',{},ac,acs); ok('departments by campus', r.res.status===200 && Array.isArray(r.data.departments));
  r = await req('/api/admin/batches',{method:'POST',body:JSON.stringify({campus_id:1,program_id:1,name:'CSE-2024',start_year:2024,end_year:2028})},ac,acs); ok('create batch', r.res.status===201);
  r = await req('/api/admin/batches?campus_id=1',{},ac,acs); ok('list batches', r.res.status===200 && r.data.batches.length>=1);
  r = await req('/api/admin/role-scopes',{method:'POST',body:JSON.stringify({user_id:1,role_name:'SUPER_ADMIN',campus_id:1})},ac,acs); ok('assign role scope', r.res.status===201);
  r = await req('/api/admin/role-scopes?user_id=1',{},ac,acs); ok('list role scopes', r.res.status===200 && r.data.role_scopes.length>=1);
  const uniq = Date.now();
  const csv = `email,full_name,roll_no,program_code,batch_year,semester,phone\nnewstu${uniq}@bitmesra.ac.in,New Student ${uniq},BTECH/${uniq}/26,BTECH-CSE,2026,1,9000000099\n`;
  r = await req('/api/admin/import/users',{method:'POST',body:JSON.stringify({type:'student',campus_code:'MESRA',csv,commit:false})},ac,acs);
  ok('import dry-run', r.res.status===200 && r.data.dry_run===true && r.data.ok===1);
  r = await req('/api/admin/import/users',{method:'POST',body:JSON.stringify({type:'student',campus_code:'MESRA',csv,commit:true})},ac,acs);
  ok('import commit', r.res.status===200 && r.data.dry_run===false && r.data.ok===1 && r.data.created.length===1);
  r = await req('/api/admin/import/jobs',{},ac,acs); ok('import jobs list', r.res.status===200 && r.data.jobs.length>=2);

  // student registration with conflict/capacity checks
  r = await req('/api/student/register',{method:'POST',body:JSON.stringify({offering_id:3})},sc,scs);
  ok('student register offering', r.res.status===201 || ((r.res.status===400||r.res.status===409) && String(r.data.error).toLowerCase().includes('already')));
  r = await req('/api/student/register',{method:'POST',body:JSON.stringify({offering_id:3})},sc,scs);
  ok('duplicate registration blocked', r.res.status===400 || r.res.status===409);

  // B2 full
  r = await req('/api/admin/registration-windows',{method:'POST',body:JSON.stringify({campus_id:1,term_code:'MO-2026',start_at:'2026-07-01',end_at:'2026-07-31',status:'open'})},ac,acs);
  ok('create registration window', r.res.status===201);
  r = await req('/api/admin/registration-windows',{},ac,acs); ok('list registration windows', r.res.status===200 && r.data.windows.length>=1);
  r = await req('/api/student/offerings?term=MO-2026',{},sc,scs); ok('student offerings list', r.res.status===200 && r.data.offerings.length>=1);
  r = await req('/api/student/add-drop',{method:'POST',body:JSON.stringify({offering_id:1,action:'drop',reason:'test'})},sc,scs);
  ok('student add-drop request', r.res.status===201);
  r = await req('/api/admin/add-drop',{},ac,acs); ok('admin add-drop list', r.res.status===200 && r.data.requests.length>=1);
  const adrId = r.data.requests[0].id;
  r = await req('/api/admin/add-drop/review',{method:'POST',body:JSON.stringify({request_id:adrId,decision:'approved'})},ac,acs);
  ok('admin add-drop approve', r.res.status===200 && r.data.status==='approved');
  // attendance lock
  r = await req('/api/faculty/attendance/lock',{method:'POST',body:JSON.stringify({offering_id:1,att_date:'2026-08-03'})},fc,fcs);
  ok('attendance lock', r.res.status===200 || r.res.status===400);
  r = await req('/api/faculty/attendance',{method:'POST',body:JSON.stringify({enrollment_id:enrollId,att_date:'2026-08-03',status:'present'})},fc,fcs);
  ok('locked attendance blocked', r.res.status===409);
  // assessment lock
  r = await req('/api/faculty/assessment/lock',{method:'POST',body:JSON.stringify({offering_id:1,component:'quiz'})},fc,fcs);
  ok('assessment lock', r.res.status===200 || r.res.status===400);
  r = await req('/api/faculty/assessment',{method:'POST',body:JSON.stringify({enrollment_id:enrollId,component:'quiz',marks_obtained:8,max_marks:10,grade:'A'})},fc,fcs);
  ok('locked assessment blocked', r.res.status===409);
  // publish results
  r = await req('/api/admin/results/publish',{method:'POST',body:JSON.stringify({term_code:'MO-2026',campus_id:1,note:'Test publish'})},ac,acs);
  ok('publish results', r.res.status===201);
  r = await req('/api/admin/results',{},ac,acs); ok('list result publications', r.res.status===200 && r.data.publications.length>=1);

  // B3
  r = await req('/api/admin/fees/invoices',{method:'POST',body:JSON.stringify({student_id:1,term:'MO-2026',amount_due:5000,due_date:'2026-09-01',campus_id:1})},ac,acs);
  ok('create fee invoice', r.res.status===201);
  const invId = r.data.id;
  r = await req('/api/admin/fees/payments',{method:'POST',body:JSON.stringify({invoice_id:invId,amount:2000,method:'upi',txn_ref:'TXN-B3-1'})},ac,acs);
  ok('record payment', r.res.status===201 && r.data.status==='partial');
  r = await req('/api/admin/fees/payments',{method:'POST',body:JSON.stringify({invoice_id:invId,amount:2000,method:'upi',txn_ref:'TXN-B3-1'})},ac,acs);
  ok('duplicate payment blocked', r.res.status===409);
  r = await req('/api/admin/fees/payments',{method:'POST',body:JSON.stringify({invoice_id:invId,amount:4000,method:'upi',txn_ref:'TXN-B3-OVER'})},ac,acs);
  ok('overpayment blocked', r.res.status===400);
  r = await req('/api/admin/fees/invoices',{},ac,acs); ok('list invoices', r.res.status===200 && r.data.invoices.length>=1);
  r = await req('/api/student/requests',{method:'POST',body:JSON.stringify({type:'bonafide',title:'Need bonafide certificate',description:'For bank'})},sc,scs);
  ok('student service request', r.res.status===201);
  r = await req('/api/student/requests',{},sc,scs); ok('student list requests', r.res.status===200 && r.data.requests.length>=1);
  r = await req('/api/admin/requests',{},ac,acs); ok('admin list requests', r.res.status===200 && r.data.requests.length>=1);
  r = await req('/api/admin/requests/update',{method:'POST',body:JSON.stringify({request_id:r.data.requests[0].id,status:'resolved'})},ac,acs);
  ok('admin update request', r.res.status===200);
  r = await req('/api/admin/hostels',{method:'POST',body:JSON.stringify({name:'Hostel-B3',type:'boys',capacity:50,campus_id:1})},ac,acs); ok('create hostel', r.res.status===201);
  r = await req('/api/admin/library/books',{method:'POST',body:JSON.stringify({isbn:'9780000000001',title:'DSA Handbook',author:'Test',copies_total:2})},ac,acs); ok('create book', r.res.status===201);
  r = await req('/api/admin/library/issue',{method:'POST',body:JSON.stringify({book_id:r.data.id,student_id:1,due_at:'2026-10-01'})},ac,acs); ok('issue book', r.res.status===201);

  // B3b
  r = await req('/api/admin/fees/structures',{method:'POST',body:JSON.stringify({campus_id:1,program_id:1,term_code:'MO-2026',head:'Tuition',amount:100000,category:'general'})},ac,acs);
  ok('create fee structure', r.res.status===201);
  r = await req('/api/admin/fees/structures',{},ac,acs); ok('list fee structures', r.res.status===200 && r.data.structures.length>=1);
  r = await req('/api/admin/fees/refunds',{method:'POST',body:JSON.stringify({invoice_id:invId,amount:500,reason:'overpayment'})},ac,acs);
  ok('create refund request', r.res.status===201);
  const refundId = r.data.id;
  r = await req('/api/admin/fees/refunds/review',{method:'POST',body:JSON.stringify({refund_id:refundId,decision:'approved'})},ac,acs);
  ok('approve refund', r.res.status===200);
  r = await req('/api/admin/hostel-allocations',{method:'POST',body:JSON.stringify({student_id:1,hostel_id:1,room_no:'B-101'})},ac,acs);
  ok('hostel allocation', r.res.status===201);
  r = await req('/api/admin/hostel-allocations',{},ac,acs); ok('list hostel allocations', r.res.status===200);
  r = await req('/api/admin/library/return',{method:'POST',body:JSON.stringify({loan_id:1})},ac,acs);
  ok('library return', r.res.status===200 || r.res.status===400);

  // B4
  r = await req('/api/public/admissions/apply',{method:'POST',body:JSON.stringify({campus_id:1,program_id:1,applicant_name:'Test Applicant',email:'applicant1@example.com',phone:'9999999999'})});
  ok('public admission apply', r.res.status===201);
  r = await req('/api/admin/admissions',{},ac,acs); ok('admin list admissions', r.res.status===200 && r.data.applications.length>=1);
  r = await req('/api/admin/admissions/review',{method:'POST',body:JSON.stringify({application_id:r.data.applications[0].id,status:'accepted',score:88})},ac,acs);
  ok('admin review admission', r.res.status===200);
  r = await req('/api/admin/exams/sessions',{method:'POST',body:JSON.stringify({campus_id:1,term_code:'MO-2026',name:'Mid Sem MO-2026',exam_type:'midsem'})},ac,acs);
  ok('create exam session', r.res.status===201);
  r = await req('/api/admin/exams/sessions',{},ac,acs); ok('list exam sessions', r.res.status===200 && r.data.sessions.length>=1);
  r = await req('/api/admin/placements/companies',{method:'POST',body:JSON.stringify({name:'Acme Corp',sector:'IT',website:'https://acme.example'})},ac,acs);
  ok('create placement company', r.res.status===201);
  r = await req('/api/admin/placements/drives',{method:'POST',body:JSON.stringify({company_id:r.data.id,title:'Acme Drive',role:'SDE',ctc_lpa:10,eligible_program:'B.Tech',drive_date:'2026-10-01',status:'open'})},ac,acs);
  ok('create placement drive', r.res.status===201);

  // B4c
  r = await req('/api/admin/admissions/convert',{method:'POST',body:JSON.stringify({application_id:1,roll_no:'BTECH/90001/26',password:'Temp@12345'})},ac,acs);
  ok('convert admission to student', r.res.status===201 && r.data.student_id);
  r = await req('/api/student/exam-forms',{method:'POST',body:JSON.stringify({exam_session_id:1})},sc,scs);
  ok('student exam form submit', r.res.status===201 || r.res.status===409);
  r = await req('/api/student/exam-forms',{},sc,scs); ok('student list exam forms', r.res.status===200);
  r = await req('/api/admin/exams/forms',{},ac,acs); ok('admin list exam forms', r.res.status===200 && r.data.forms.length>=1);
  r = await req('/api/admin/exams/forms/review',{method:'POST',body:JSON.stringify({form_id:r.data.forms[0].id,status:'approved'})},ac,acs);
  ok('admin review exam form', r.res.status===200);

  // B5
  r = await req('/api/health'); ok('health endpoint', r.res.status===200 && r.data.ok===true);
  r = await req('/api/ready'); ok('ready endpoint', r.res.status===200 && r.data.db===true);
  r = await req('/api/admin/audit',{},ac,acs); ok('admin audit list', r.res.status===200 && Array.isArray(r.data.audit));
  // security negatives
  r = await req('/api/student/grievances',{method:'POST',body:JSON.stringify({subject:'No CSRF',description:'x',category:'erp'})},sc,'');
  ok('missing CSRF blocked', r.res.status===403);
  r = await req('/api/admin/registration-windows',{method:'POST',body:JSON.stringify({campus_id:1,term_code:'MO-2026',start_at:'2026-08-01',end_at:'2026-08-15',status:'open'})},ac,acs);
  ok('duplicate window blocked', r.res.status===409);

  console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
  await stopServer();
  process.exit(fail?1:0);
}
main().catch(async (e)=>{ console.error(e); await stopServer(); process.exit(1); });
