let currentUser = null;
let csrfToken = null;
function val(id){ const el=document.getElementById(id); return el?el.value:''; }
function esc(s){ return String(s??'').replace(/[&<>"']/g, c=>({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c])); }
async function api(path, opts={}){
  const headers = {'Content-Type':'application/json', ...(opts.headers||{})};
  if (csrfToken && opts.method && opts.method.toUpperCase() !== 'GET') headers['x-csrf-token'] = csrfToken;
  const res = await fetch(path, {headers, ...opts});
  const data = await res.json().catch(()=>({}));
  if(!res.ok) throw Object.assign(new Error(data.error || 'Request failed'), {status:res.status, data});
  return data;
}
function showMsg(id, text, type='info'){ const el=document.getElementById(id); if(el) el.innerHTML = `<div class="msg ${type}">${esc(text)}</div>`; }
function clearMsg(id){ const el=document.getElementById(id); if(el) el.innerHTML=''; }
function setMain(html){ document.getElementById('mainContent').innerHTML = html; }
function fmtDate(s){ if(!s) return '-'; try { return new Date(String(s).endsWith('Z')?s:s+'Z').toLocaleString(); } catch { return s; } }

function viewFromHash(){ const h=(location.hash||'').replace('#','').trim().toLowerCase(); return h || null; }
async function init(){
  try{
    const {user} = await api('/api/auth/me');
    if(user){ currentUser=user; csrfToken=user.csrfToken||null; renderApp(); loadView(viewFromHash() || defaultView()); }
    else { showLogin(); }
  }catch(e){ showLogin(); }
}
window.addEventListener('hashchange', ()=>{ if(currentUser) loadView(viewFromHash() || defaultView()); });
function showLogin(){
  document.getElementById('loginView').classList.remove('hidden');
  document.getElementById('appView').classList.add('hidden');
  document.getElementById('logoutBtn').classList.add('hidden');
}
function renderApp(){
  document.getElementById('loginView').classList.add('hidden');
  document.getElementById('appView').classList.remove('hidden');
  document.getElementById('logoutBtn').classList.remove('hidden');
  document.getElementById('whoName').textContent = currentUser.full_name;
  document.getElementById('whoRole').textContent = currentUser.role + (currentUser.campus_name ? ' • ' + currentUser.campus_name : (currentUser.campus_id ? ' • Campus #'+currentUser.campus_id : ''));
  document.getElementById('whoEmail').textContent = currentUser.email;
  const warn = document.getElementById('roleWarn');
  if(warn) warn.innerHTML = `Logged in as <strong>${esc(currentUser.role)}</strong>. Data/actions are restricted to this role. <a href="#" onclick="logout();return false;">Switch account</a>`;
  const navs = {
    STUDENT: [['dashboard','Dashboard'],['profile','My Profile'],['enrollments','Enrollments'],['registration','Course Registration'],['attendance','Attendance'],['results','Results'],['fees','Fees'],['receipts','Receipts'],['requests','Requests'],['exams','Exam Forms'],['grievances','Grievances'],['placements','Placements'],['password','Password'],['assistant','BIT Assist (AI)']],
    FACULTY: [['dashboard','Dashboard'],['offerings','My Offerings'],['markAttendance','Mark Attendance'],['addAssessment','Add Assessment'],['password','Password'],['assistant','BIT Assist (AI)']],
    ADMIN: [['dashboard','Dashboard'],['users','Users'],['masters','Masters/Import'],['academicsOps','Academics Ops'],['admissionsOps','Admissions/Exams'],['grievances','Grievance Queue'],['postNotice','Post Notice'],['payments','Payments'],['hr','HR'],['inventory','Inventory'],['research','Research'],['alumni','Alumni'],['reports','Reports'],['password','Password'],['assistant','BIT Assist (AI)']],
  };
  const roleKey = ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','ADMISSION_ADMIN','EXAM_ADMIN','ACCOUNTS_ADMIN'].includes(currentUser.role) ? 'ADMIN' : currentUser.role;
  const items = navs[roleKey] || [['dashboard','Dashboard']];
  document.getElementById('sideNav').innerHTML = items.map(([k,label])=>`<a class="side-link" data-view="${k}" onclick="loadView('${k}');return false;">${label}</a>`).join('');
}
function defaultView(){ return 'dashboard'; }
function setActive(view){ document.querySelectorAll('.side-link').forEach(a=>a.classList.toggle('active', a.dataset.view===view)); }

async function login(){
  clearMsg('loginMsg');
  const email = document.getElementById('loginEmail').value.trim();
  const password = document.getElementById('loginPassword').value;
  try{
    // ensure any previous session is cleared before new login
    try{ await api('/api/auth/logout',{method:'POST',body:'{}'});}catch(e){}
    const data = await api('/api/auth/login', {method:'POST', body: JSON.stringify({email,password})});
    // fully reset previous state to avoid stale profile/data
    currentUser = null; csrfToken = null;
    try{ localStorage.clear(); sessionStorage.clear(); }catch(e){}
    currentUser = data.user; csrfToken = data.csrfToken || null;
    location.hash = '#dashboard';
    renderApp();
    await loadView('dashboard');
    const pw = document.getElementById('loginPassword'); if(pw) pw.value='';
  }catch(e){ showMsg('loginMsg', e.message, 'err'); }
}
async function logout(){
  try{ await api('/api/auth/logout',{method:'POST',body:'{}'});}catch(e){}
  currentUser=null; csrfToken=null;
  try{ localStorage.clear(); sessionStorage.clear(); }catch(e){}
  location.hash = '';
  location.href = '/portal';
}

async function loadView(view){
  setActive(view);
  try{
    if(!currentUser){ showLogin(); return; }
    const role = currentUser.role;
    const isAdmin = ['ADMIN','SUPER_ADMIN','CAMPUS_ADMIN','ADMISSION_ADMIN','EXAM_ADMIN','ACCOUNTS_ADMIN'].includes(role);
    const studentViews = new Set(['dashboard','profile','enrollments','registration','attendance','results','fees','receipts','requests','exams','notices','documents','password','assistant']);
    const facultyViews = new Set(['dashboard','offerings','markAttendance','addAssessment','documents','password','assistant']);
    const adminViews = new Set(['dashboard','users','masters','academicsOps','admissionsOps','grievances','service','hostel','library','placements','hr','inventory','research','alumni','reports','audit','documents','password','assistant','fees','students','faculty']);
    const allowed = role==='STUDENT' ? studentViews : role==='FACULTY' ? facultyViews : adminViews;
    if(view && !allowed.has(view)) {
      return setMain(`<div class="panel-card"><div class="msg err">Access denied: your role (${esc(role)}) cannot access this module.</div><p class="muted">You are logged in as <strong>${esc(currentUser.full_name||'')}</strong> (${esc(role)}). Use the menu for allowed modules or logout to switch account.</p><div style="margin-top:10px"><button class="btn small" onclick="loadView('dashboard')">Go to Dashboard</button> <button class="btn small outline" onclick="logout()">Logout / Switch Account</button></div></div>`);
    }
    if(view==='password'){
      return setMain(`<div class="panel-card"><h2>Change Password</h2>
        <form class="form-grid" onsubmit="event.preventDefault();changePassword()">
          <label>Current password<input id="cp_current" type="password" required></label>
          <label>New password<input id="cp_new" type="password" required minlength="8"></label>
          <div class="full form-actions"><button class="btn btn-primary" type="submit">Update Password</button></div>
        </form><div id="cpMsg" class="notice"></div></div>`);
    }
    if(view==='documents'){
      const {documents} = await api('/api/documents');
      return setMain(`<div class="panel-card"><h2>Documents</h2>
        <form class="form-grid" onsubmit="event.preventDefault();uploadDoc()">
          <label>Title<input id="docTitle" placeholder="Document title"></label>
          <label>File<input id="docFile" type="file"></label>
          <div class="full form-actions"><button class="btn btn-primary" type="submit">Upload</button></div>
        </form><div id="docMsg" class="notice"></div></div>
        <div class="panel-card"><h3>Uploaded Documents</h3>
        <table><tr><th>Title</th><th>Type</th><th>Size</th><th>Date</th><th>Open</th></tr>
        ${documents.map(d=>`<tr><td>${esc(d.title||'')}</td><td>${esc(d.mime_type||'')}</td><td>${n(d.size_bytes||0)} B</td><td>${fmtDate(d.created_at)}</td><td><a class="btn btn-small outline" href="/api/documents/file/${d.id}" target="_blank">Open</a></td></tr>`).join('')||'<tr><td colspan="5">No documents.</td></tr>'}
        </table></div>`);
    }
    if(role==='STUDENT') return await loadStudentView(view);
    if(role==='FACULTY') return await loadFacultyView(view);
    if(isAdmin) return await loadAdminView(view);
  }catch(e){
    setMain(`<div class="panel-card"><h2>Error</h2><div class="msg err">${esc(e.message)}</div></div>`);
  }
}
async function changePassword(){
  try{
    await api('/api/auth/change-password',{method:'POST',body:JSON.stringify({current_password:document.getElementById('cp_current').value,new_password:document.getElementById('cp_new').value})});
    showMsg('cpMsg','Password updated.','ok');
    document.getElementById('cp_current').value=''; document.getElementById('cp_new').value='';
  }catch(e){ showMsg('cpMsg', e.message, 'err'); }
}

// ---------- STUDENT ----------
async function loadStudentView(view){
  if(view==='dashboard'){
    const me = await api('/api/student/me');
    const att = await api('/api/student/attendance');
    const fees = await api('/api/student/fees');
    const due = fees.invoices.reduce((s,i)=>s+(i.amount_due-i.amount_paid),0);
    const avg = att.attendance.length ? Math.round(att.attendance.reduce((s,a)=>s+a.percentage,0)/att.attendance.length) : 0;
    setMain(`
      <div class="panel-card"><h2>Student Dashboard</h2><p class="small">Welcome, ${esc(me.user.full_name)}. Data shown is scoped to your account (RBAC/data isolation).</p></div>
      <div class="kpi-grid">
        <div class="kpi"><div class="v">${esc(me.profile.roll_no)}</div><div class="k">Roll No</div></div>
        <div class="kpi"><div class="v">${esc(me.profile.semester)}</div><div class="k">Semester</div></div>
        <div class="kpi"><div class="v">${avg}%</div><div class="k">Avg Attendance</div></div>
        <div class="kpi"><div class="v">₹${due.toLocaleString('en-IN')}</div><div class="k">Fee Due</div></div>
      </div>
      <div class="panel-card"><h3>Profile Summary</h3>
        <table><tr><th>Name</th><th>Program</th><th>Department</th><th>Batch</th><th>Hostel</th></tr>
        <tr><td>${esc(me.profile.full_name||me.user.full_name)}</td><td>${esc(me.profile.program_name)}</td><td>${esc(me.profile.department_name)}</td><td>${esc(me.profile.batch_year)}</td><td>${esc(me.profile.hostel_status)}</td></tr></table>
      </div>`);
  }
  if(view==='profile'){
    const me = await api('/api/student/me');
    const p = me.profile;
    setMain(`<div class="panel-card"><h2>My Profile</h2>
      <table>
        <tr><th>Full Name</th><td>${esc(me.user.full_name)}</td></tr>
        <tr><th>Email</th><td>${esc(me.user.email)}</td></tr>
        <tr><th>Roll No</th><td>${esc(p.roll_no)}</td></tr>
        <tr><th>Program</th><td>${esc(p.program_name)} (${esc(p.program_code)})</td></tr>
        <tr><th>Department</th><td>${esc(p.department_name)}</td></tr>
        <tr><th>Batch / Semester</th><td>${esc(p.batch_year)} / ${esc(p.semester)}</td></tr>
        <tr><th>Phone</th><td>${esc(p.phone||'-')}</td></tr>
        <tr><th>Hostel Status</th><td>${esc(p.hostel_status||'-')}</td></tr>
      </table></div>`);
  }
  if(view==='enrollments'){
    const {enrollments} = await api('/api/student/enrollments');
    setMain(`<div class="panel-card"><h2>My Enrollments</h2>
      <table><tr><th>Code</th><th>Course</th><th>Credits</th><th>Term</th><th>Faculty</th><th>Schedule</th><th>Status</th></tr>
      ${enrollments.map(e=>`<tr><td>${esc(e.code)}</td><td>${esc(e.title)}</td><td>${esc(e.credits)}</td><td>${esc(e.term)}</td><td>${esc(e.faculty_name||'-')}</td><td>${dayName(e.day_of_week)} ${esc(e.start_hour)}:00-${esc(e.end_hour)}:00 (${esc(e.room||'-')})</td><td>${esc(e.status)}</td></tr>`).join('') || '<tr><td colspan="7">No enrollments.</td></tr>'}
      </table></div>`);
  }
  if(view==='registration') {
    const offs = await api('/api/student/offerings');
    setMain(`<div class="page-header"><div><div class="eyebrow">B2 Academics</div><h1>Course Registration</h1><p class="muted">Register for active-term offerings. Timetable/capacity/duplicate checks are enforced by server.</p></div></div>
      <div class="panel-card"><h3>Available Offerings</h3><div class="table-wrap"><table><tr><th>Code</th><th>Course</th><th>Term</th><th>Faculty</th><th>Slot</th><th>Room</th><th>Action</th></tr>
      ${offs.offerings.map(o=>{ const slot = (o.day_of_week&&o.start_hour!=null)?`D${o.day_of_week} ${o.start_hour}:00-${o.end_hour}:00`:'TBA'; return `<tr><td>${esc(o.code)}</td><td>${esc(o.title)}</td><td>${esc(o.term)}</td><td>${esc(o.faculty_name||'TBA')}</td><td>${esc(slot)}</td><td>${esc(o.room||'')}</td><td><button class="btn btn-small" onclick="registerOffering(${o.id})">Register</button></td></tr>`; }).join('') || '<tr><td colspan="7">No offerings</td></tr>'}
      </table></div><div id="regMsg" class="notice"></div></div>`);
  }
  if(view==='attendance'){
    const {attendance} = await api('/api/student/attendance');
    setMain(`<div class="panel-card"><h2>My Attendance</h2>
      <table><tr><th>Course</th><th>Present</th><th>Absent</th><th>Late</th><th>Total</th><th>%</th></tr>
      ${attendance.map(a=>`<tr><td>${esc(a.code)} - ${esc(a.title)}</td><td>${a.present}</td><td>${a.absent}</td><td>${a.late}</td><td>${a.total_classes}</td><td><strong>${a.percentage}%</strong></td></tr>`).join('') || '<tr><td colspan="6">No attendance records.</td></tr>'}
      </table></div>`);
  }
  if(view==='results'){
    const {results} = await api('/api/student/results');
    setMain(`<div class="panel-card"><h2>My Results / Assessments</h2>
      <table><tr><th>Course</th><th>Component</th><th>Marks</th><th>Grade</th><th>Updated</th></tr>
      ${results.map(r=>`<tr><td>${esc(r.code)} - ${esc(r.title)}</td><td>${esc(r.component)}</td><td>${r.marks_obtained}/${r.max_marks}</td><td>${esc(r.grade||'-')}</td><td>${fmtDate(r.updated_at)}</td></tr>`).join('') || '<tr><td colspan="5">No results yet.</td></tr>'}
      </table></div>`);
  }
  if(view==='requests'){
    const data = await api('/api/student/requests');
    setMain(`<div class="page-header"><div><div class="eyebrow">Services</div><h1>Service Requests</h1></div></div>
      <div class="panel-card"><h3>New Request</h3><form class="form-grid" onsubmit="event.preventDefault();createRequest()"><label>Type<input id="reqType" placeholder="bonafide/transcript/hostel"></label><label>Title<input id="reqTitle"></label><label class="full">Description<textarea id="reqDesc"></textarea></label><div class="full form-actions"><button class="btn btn-primary" type="submit">Submit</button></div></form><div id="reqMsg" class="notice"></div></div>
      <div class="panel-card"><h3>My Requests</h3><div class="table-wrap"><table><tr><th>ID</th><th>Type</th><th>Title</th><th>Status</th></tr>${data.requests.map(r=>`<tr><td>${r.id}</td><td>${esc(r.type)}</td><td>${esc(r.title)}</td><td>${esc(r.status)}</td></tr>`).join('')||'<tr><td colspan="4">None</td></tr>'}</table></div></div>`);
    return;
  }
  if(view==='exams'){
    const data = await api('/api/student/exam-forms');
    setMain(`<div class="page-header"><div><div class="eyebrow">Exams</div><h1>Exam Forms</h1></div></div>
      <div class="panel-card"><h3>Submit Exam Form</h3><form class="form-grid" onsubmit="event.preventDefault();submitExamForm()"><label>Exam Session ID<input id="examSessionId" placeholder="1"></label><div class="full form-actions"><button class="btn btn-primary" type="submit">Submit</button></div></form><div id="examMsg" class="notice"></div></div>
      <div class="panel-card"><h3>My Exam Forms</h3><div class="table-wrap"><table><tr><th>ID</th><th>Session</th><th>Term</th><th>Status</th></tr>${data.forms.map(f=>`<tr><td>${f.id}</td><td>${esc(f.session_name||'')}</td><td>${esc(f.term_code||'')}</td><td>${esc(f.status)}</td></tr>`).join('')||'<tr><td colspan="4">None</td></tr>'}</table></div></div>`);
    return;
  }
  if(view==='fees'){
    const {invoices,payments} = await api('/api/student/fees');
    setMain(`<div class="panel-card"><h2>Fee Invoices</h2>
      <div id="payMsg" class="notice"></div>
      <table><tr><th>Term</th><th>Due</th><th>Paid</th><th>Balance</th><th>Status</th><th>Due Date</th><th>Action</th></tr>
      ${invoices.map(i=>{ const bal=(Number(i.amount_due||0)-Number(i.amount_paid||0)); return `<tr><td>${esc(i.term)}</td><td>Rs ${n(i.amount_due)}</td><td>Rs ${n(i.amount_paid)}</td><td>Rs ${n(bal)}</td><td><span class="pill ${esc(i.status)}">${esc(i.status)}</span></td><td>${esc(i.due_date||'-')}</td><td>${bal>0?`<button class="btn btn-small" onclick="payInvoice(${i.id})">Pay Now</button>`:'<span class="tag">Paid</span>'}</td></tr>`; }).join('') || '<tr><td colspan="7">No invoices.</td></tr>'}
      </table></div>
      <div class="panel-card"><h3>Payment History / Receipts</h3>
      <table><tr><th>Term</th><th>Amount</th><th>Method</th><th>Txn Ref</th><th>Paid At</th><th>Receipt</th></tr>
      ${payments.map(p=>`<tr><td>${esc(p.term)}</td><td>Rs ${n(p.amount)}</td><td>${esc(p.method)}</td><td>${esc(p.txn_ref)}</td><td>${fmtDate(p.paid_at)}</td><td><button class="btn btn-small outline" onclick="printReceipt('${esc(p.txn_ref)}','${esc(p.term)}','${n(p.amount)}','${esc(p.paid_at||'')}')">Print</button></td></tr>`).join('') || '<tr><td colspan="6">No payments.</td></tr>'}
      </table><p class="small" style="margin-top:10px">Payment gateway: mock/demo mode active. Real gateway plugs in via adapter when credentials are configured.</p></div>`);
  }
  if(view==='receipts'){
    const {receipts} = await api('/api/student/receipts');
    setMain(`<div class="panel-card"><h2>Fee Receipts</h2>
      <table><tr><th>Receipt/Txn</th><th>Invoice</th><th>Amount</th><th>Method</th><th>Paid At</th><th>Status</th></tr>
      ${receipts.map(r=>`<tr><td>${esc(r.txn_ref||r.id)}</td><td>${esc(r.invoice_no||r.invoice_id)}</td><td>Rs ${n(r.amount)}</td><td>${esc(r.method||'-')}</td><td>${fmtDate(r.paid_at)}</td><td>${esc(r.invoice_status||'-')}</td></tr>`).join('') || '<tr><td colspan="6">No receipts yet.</td></tr>'}
      </table></div>`);
    return;
  }
  if(view==='grievances'){
    const {grievances} = await api('/api/student/grievances');
    setMain(`<div class="panel-card"><h2>My Grievances</h2>
      <div id="gMsg"></div>
      <div class="form-row">
        <div><label>Subject</label><input id="gSubject" placeholder="Issue summary"/></div>
        <div><label>Category</label><select id="gCat"><option value="erp">ERP</option><option value="academic">Academic</option><option value="exam">Exam</option><option value="fee">Fee</option><option value="library">Library</option><option value="hostel">Hostel</option><option value="general">General</option></select></div>
      </div>
      <label>Description</label><textarea id="gDesc" rows="3" placeholder="Describe the issue"></textarea>
      <div style="margin-top:10px"><button class="btn small" onclick="submitGrievance()">Submit Grievance</button></div></div>
      <div class="panel-card"><h3>My Tickets</h3>
      <table><tr><th>ID</th><th>Subject</th><th>Category</th><th>Status</th><th>Priority</th><th>Created</th></tr>
      ${grievances.map(g=>`<tr><td>#${g.id}</td><td>${esc(g.subject)}</td><td>${esc(g.category)}</td><td><span class="pill ${esc(g.status)}">${esc(g.status)}</span></td><td>P${g.priority}</td><td>${fmtDate(g.created_at)}</td></tr>`).join('') || '<tr><td colspan="6">No grievances.</td></tr>'}
      </table></div>`);
  }
  if(view==='placements'){
    const {drives} = await api('/api/placements/drives');
    setMain(`<div class="panel-card"><h2>Placement Drives</h2>
      <div id="plMsg"></div>
      <table><tr><th>Company</th><th>Role</th><th>CTC (LPA)</th><th>Eligible</th><th>Date</th><th>Status</th><th>Action</th></tr>
      ${drives.map(d=>`<tr><td>${esc(d.company_name)}</td><td>${esc(d.title)}<div class="small">${esc(d.role||'')}</div></td><td>${d.ctc_lpa??'-'}</td><td>${esc(d.eligible_program||'-')}</td><td>${esc(d.drive_date||'-')}</td><td><span class="pill ${esc(d.status)}">${esc(d.status)}</span></td><td>${d.status==='open'?`<button class="btn small" onclick="applyDrive(${d.id})">Apply</button>`:'-'}</td></tr>`).join('') || '<tr><td colspan="7">No drives.</td></tr>'}
      </table></div>`);
  }
  if(view==='assistant') return renderAssistant();
}
async function submitGrievance(){
  const subject=document.getElementById('gSubject').value.trim();
  const description=document.getElementById('gDesc').value.trim();
  const category=document.getElementById('gCat').value;
  if(!subject||!description) return showMsg('gMsg','Subject and description required.','err');
  try{ await api('/api/student/grievances',{method:'POST',body:JSON.stringify({subject,description,category})}); showMsg('gMsg','Grievance submitted.','ok'); setTimeout(()=>loadView('grievances'),700);}catch(e){showMsg('gMsg',e.message,'err');}
}
async function applyDrive(drive_id){
  try{ await api('/api/placements/apply',{method:'POST',body:JSON.stringify({drive_id})}); showMsg('plMsg','Applied successfully.','ok'); }
  catch(e){ showMsg('plMsg',e.message,'err'); }
}

// ---------- FACULTY ----------
async function loadFacultyView(view){
  if(view==='dashboard'){
    const {offerings} = await api('/api/faculty/offerings');
    const totalStudents = offerings.reduce((s,o)=>s+o.enrolled_count,0);
    setMain(`<div class="panel-card"><h2>Faculty Dashboard</h2><p class="small">Welcome, ${esc(currentUser.full_name)}. You can see only your assigned offerings (data isolation).</p></div>
      <div class="kpi-grid"><div class="kpi"><div class="v">${offerings.length}</div><div class="k">My Offerings</div></div><div class="kpi"><div class="v">${totalStudents}</div><div class="k">Enrolled Students</div></div><div class="kpi"><div class="v">MO-2026</div><div class="k">Current Term</div></div><div class="kpi"><div class="v">OK</div><div class="k">ERP Status</div></div></div>
      <div class="panel-card"><h3>My Offerings</h3>${renderOfferingsTable(offerings)}</div>`);
  }
  if(view==='offerings'){
    const {offerings} = await api('/api/faculty/offerings');
    setMain(`<div class="panel-card"><h2>My Course Offerings</h2>${renderOfferingsTable(offerings)}</div>`);
  }
  if(view==='markAttendance'){
    const {offerings} = await api('/api/faculty/offerings');
    setMain(`<div class="panel-card"><h2>Mark Attendance</h2><p class="small">Select an offering and mark attendance (upsert by date). Ownership is enforced server-side.</p>
      <div id="attMsg"></div>
      <label>Offering</label>
      <select id="attOffering" onchange="loadOfferingStudents(this.value)">${offerings.map(o=>`<option value="${o.id}">${esc(o.code)} - ${esc(o.title)} (${esc(o.term)} Sec ${esc(o.section)})</option>`).join('')}</select>
      <div class="form-row"><div><label>Date</label><input id="attDate" type="date" value="${new Date().toISOString().slice(0,10)}"/></div>
      <div><label>Status</label><select id="attStatus"><option value="present">Present</option><option value="absent">Absent</option><option value="late">Late</option></select></div></div>
      <label>Student (enrollment)</label><select id="attStudent"></select>
      <div style="margin-top:10px"><button class="btn small" onclick="submitAttendance()">Save Attendance</button></div>
      </div>`);
    if(offerings[0]) loadOfferingStudents(offerings[0].id);
  }
  if(view==='addAssessment'){
    const {offerings} = await api('/api/faculty/offerings');
    setMain(`<div class="panel-card"><h2>Add Assessment</h2><p class="small">Server validates ownership and marks range.</p>
      <div id="asMsg"></div>
      <label>Offering</label><select id="asOffering" onchange="loadOfferingStudentsForAssess(this.value)">${offerings.map(o=>`<option value="${o.id}">${esc(o.code)} - ${esc(o.title)} (${esc(o.term)})</option>`).join('')}</select>
      <label>Student (enrollment)</label><select id="asStudent"></select>
      <div class="form-row"><div><label>Component</label><select id="asComp"><option>mid</option><option>end</option><option>quiz</option><option>lab</option><option>assignment</option></select></div>
      <div><label>Grade (optional)</label><input id="asGrade" placeholder="A/B+/..."/></div></div>
      <div class="form-row"><div><label>Marks Obtained</label><input id="asMarks" type="number" min="0" /></div><div><label>Max Marks</label><input id="asMax" type="number" min="1" value="30"/></div></div>
      <div style="margin-top:10px"><button class="btn small" onclick="submitAssessment()">Save Assessment</button></div>
    </div>`);
    if(offerings[0]) loadOfferingStudentsForAssess(offerings[0].id);
  }
  if(view==='assistant') return renderAssistant();
}
function renderOfferingsTable(offerings){
  return `<table><tr><th>Code</th><th>Course</th><th>Term</th><th>Section</th><th>Schedule</th><th>Enrolled</th></tr>
    ${offerings.map(o=>`<tr><td>${esc(o.code)}</td><td>${esc(o.title)}</td><td>${esc(o.term)}</td><td>${esc(o.section)}</td><td>${dayName(o.day_of_week)} ${esc(o.start_hour)}:00-${esc(o.end_hour)}:00 (${esc(o.room||'-')})</td><td>${o.enrolled_count}</td></tr>`).join('') || '<tr><td colspan="6">No offerings.</td></tr>'}</table>`;
}
async function loadOfferingStudents(offeringId){
  if(!offeringId) return;
  const {students} = await api(`/api/faculty/offering/${offeringId}/students`);
  document.getElementById('attStudent').innerHTML = students.map(s=>`<option value="${s.enrollment_id}">${esc(s.roll_no)} - ${esc(s.full_name)}</option>`).join('') || '<option value="">No students</option>';
}
async function loadOfferingStudentsForAssess(offeringId){
  if(!offeringId) return;
  const {students} = await api(`/api/faculty/offering/${offeringId}/students`);
  document.getElementById('asStudent').innerHTML = students.map(s=>`<option value="${s.enrollment_id}">${esc(s.roll_no)} - ${esc(s.full_name)}</option>`).join('') || '<option value="">No students</option>';
}
async function submitAttendance(){
  const body = { enrollment_id:Number(document.getElementById('attStudent').value), att_date:document.getElementById('attDate').value, status:document.getElementById('attStatus').value };
  if(!body.enrollment_id) return showMsg('attMsg','Select a student.','err');
  try{ await api('/api/faculty/attendance',{method:'POST',body:JSON.stringify(body)}); showMsg('attMsg','Attendance saved.','ok'); }catch(e){ showMsg('attMsg',e.message,'err'); }
}
async function submitAssessment(){
  const body = { enrollment_id:Number(document.getElementById('asStudent').value), component:document.getElementById('asComp').value, marks_obtained:Number(document.getElementById('asMarks').value), max_marks:Number(document.getElementById('asMax').value), grade:document.getElementById('asGrade').value.trim()||null };
  if(!body.enrollment_id) return showMsg('asMsg','Select a student.','err');
  try{ await api('/api/faculty/assessment',{method:'POST',body:JSON.stringify(body)}); showMsg('asMsg','Assessment saved.','ok'); }catch(e){ showMsg('asMsg',e.message,'err'); }
}

// ---------- ADMIN ----------
async function loadAdminView(view){
  if(view==='hr'){
    const d = await api('/api/admin/hr');
    setMain(`<div class="panel-card"><h2>HR / Employees</h2><form class="form-grid" onsubmit="event.preventDefault();createHr()"><label>Employee Code<input id="hr_code"></label><label>Designation<input id="hr_desig"></label><label>Department<input id="hr_dept"></label><div class="full form-actions"><button class="btn btn-primary" type="submit">Add</button></div></form><div id="hrMsg" class="notice"></div></div><div class="panel-card"><h3>Employees</h3><table><tr><th>ID</th><th>Code</th><th>Designation</th><th>Department</th><th>Status</th></tr>${d.employees.map(e=>`<tr><td>${e.id}</td><td>${esc(e.employee_code||'')}</td><td>${esc(e.designation||'')}</td><td>${esc(e.department_name||'')}</td><td>${esc(e.status||'')}</td></tr>`).join('')||'<tr><td colspan="5">None</td></tr>'}</table></div>`);
    return;
  }
  if(view==='inventory'){
    const d = await api('/api/admin/inventory');
    setMain(`<div class="panel-card"><h2>Inventory</h2><form class="form-grid" onsubmit="event.preventDefault();createInv()"><label>Name<input id="inv_name"></label><label>Category<input id="inv_cat"></label><label>Qty<input id="inv_qty" type="number" value="0"></label><label>Location<input id="inv_loc"></label><div class="full form-actions"><button class="btn btn-primary" type="submit">Add</button></div></form><div id="invMsg" class="notice"></div></div><div class="panel-card"><h3>Items</h3><table><tr><th>ID</th><th>Name</th><th>Category</th><th>Qty</th><th>Location</th></tr>${d.items.map(i=>`<tr><td>${i.id}</td><td>${esc(i.name)}</td><td>${esc(i.category||'')}</td><td>${esc(i.qty)}</td><td>${esc(i.location||'')}</td></tr>`).join('')||'<tr><td colspan="5">None</td></tr>'}</table></div>`);
    return;
  }
  if(view==='research'){
    const d = await api('/api/admin/research');
    setMain(`<div class="panel-card"><h2>Research Projects</h2><form class="form-grid" onsubmit="event.preventDefault();createResearch()"><label>Title<input id="res_title"></label><label>PI Name<input id="res_pi"></label><label>Funding Agency<input id="res_fund"></label><div class="full form-actions"><button class="btn btn-primary" type="submit">Add</button></div></form><div id="resMsg" class="notice"></div></div><div class="panel-card"><h3>Projects</h3><table><tr><th>ID</th><th>Title</th><th>PI</th><th>Funding</th><th>Status</th></tr>${d.projects.map(p=>`<tr><td>${p.id}</td><td>${esc(p.title)}</td><td>${esc(p.pi_name||'')}</td><td>${esc(p.funding_agency||'')}</td><td>${esc(p.status||'')}</td></tr>`).join('')||'<tr><td colspan="5">None</td></tr>'}</table></div>`);
    return;
  }
  if(view==='alumni'){
    const d = await api('/api/admin/alumni');
    setMain(`<div class="panel-card"><h2>Alumni</h2><form class="form-grid" onsubmit="event.preventDefault();createAlumni()"><label>Name<input id="al_name"></label><label>Batch Year<input id="al_batch" type="number"></label><label>Program<input id="al_prog"></label><label>Email<input id="al_email"></label><label>Current Org<input id="al_org"></label><div class="full form-actions"><button class="btn btn-primary" type="submit">Add</button></div></form><div id="alMsg" class="notice"></div></div><div class="panel-card"><h3>Alumni Records</h3><table><tr><th>ID</th><th>Name</th><th>Batch</th><th>Program</th><th>Email</th></tr>${d.alumni.map(a=>`<tr><td>${a.id}</td><td>${esc(a.name)}</td><td>${esc(a.batch_year||'')}</td><td>${esc(a.program||'')}</td><td>${esc(a.email||'')}</td></tr>`).join('')||'<tr><td colspan="5">None</td></tr>'}</table></div>`);
    return;
  }
  if(view==='reports'){
    const d = await api('/api/admin/reports/summary');
    const s = d.summary || {};
    setMain(`<div class="panel-card"><h2>Reports Summary</h2>
      <div class="kpi-grid">
        <div class="kpi"><div class="v">${esc(s.students??0)}</div><div class="k">Students</div></div>
        <div class="kpi"><div class="v">${esc(s.invoices??0)}</div><div class="k">Invoices</div></div>
        <div class="kpi"><div class="v">Rs ${n(s.paid||0)}</div><div class="k">Collected</div></div>
        <div class="kpi"><div class="v">${esc(s.openGrievances??0)}</div><div class="k">Open Grievances</div></div>
      </div>
      <div class="panel-card"><h3>Admissions</h3><p>Total applications: <strong>${esc(s.applications??0)}</strong></p></div>
      <p class="small">Scope: ${esc(s.campusId ? 'Campus '+s.campusId : 'All accessible campuses')}</p></div>`);
    return;
  }
  if(view==='academicsOps') {
    const wins = await api('/api/admin/registration-windows');
    const adds = await api('/api/admin/add-drop');
    const pubs = await api('/api/admin/results');
    setMain(`
      <div class="page-header"><div><div class="eyebrow">B2</div><h1>Academics Ops</h1><p class="muted">Registration windows, add/drop review, result publications.</p></div></div>
      <div class="panel-card"><h3>Create Registration Window</h3><form class="form-grid" onsubmit="event.preventDefault();createWindow()">
        <label>Campus ID<input id="rwCampus" placeholder="1"></label>
        <label>Term Code<input id="rwTerm" value="MO-2026"></label>
        <label>Start<input id="rwStart" type="date"></label>
        <label>End<input id="rwEnd" type="date"></label>
        <div class="full form-actions"><button class="btn btn-primary" type="submit">Create Window</button></div>
      </form><div id="rwMsg" class="notice"></div></div>
      <div class="panel-card"><h3>Registration Windows</h3><div class="table-wrap"><table><tr><th>ID</th><th>Campus</th><th>Term</th><th>Start</th><th>End</th><th>Status</th></tr>${wins.windows.map(w=>`<tr><td>${w.id}</td><td>${esc(w.campus_name||'')}</td><td>${esc(w.term_code)}</td><td>${esc(w.start_at)}</td><td>${esc(w.end_at)}</td><td>${esc(w.status)}</td></tr>`).join('')||'<tr><td colspan="6">None</td></tr>'}</table></div></div>
      <div class="panel-card"><h3>Add/Drop Requests</h3><div class="table-wrap"><table><tr><th>ID</th><th>Student</th><th>Course</th><th>Action</th><th>Status</th><th>Review</th></tr>${adds.requests.map(r=>`<tr><td>${r.id}</td><td>${esc(r.student_name||'')} (${esc(r.roll_no||'')})</td><td>${esc(r.course_code||'')}</td><td>${esc(r.action)}</td><td>${esc(r.status)}</td><td>${r.status==='pending'?`<button class="btn btn-small" onclick="reviewAddDrop(${r.id},'approved')">Approve</button> <button class="btn btn-small" onclick="reviewAddDrop(${r.id},'rejected')">Reject</button>`:''}</td></tr>`).join('')||'<tr><td colspan="6">None</td></tr>'}</table></div><div id="adMsg" class="notice"></div></div>
      <div class="panel-card"><h3>Publish Results</h3><form class="form-grid" onsubmit="event.preventDefault();publishResults()"><label>Term<input id="pubTerm" value="MO-2026"></label><label>Campus ID<input id="pubCampus" placeholder="1"></label><label class="full">Note<input id="pubNote"></label><div class="full form-actions"><button class="btn btn-primary" type="submit">Publish</button></div></form><div id="pubMsg" class="notice"></div></div>
      <div class="panel-card"><h3>Result Publications</h3><div class="table-wrap"><table><tr><th>ID</th><th>Term</th><th>Campus</th><th>By</th><th>At</th></tr>${pubs.publications.map(p=>`<tr><td>${p.id}</td><td>${esc(p.term_code)}</td><td>${esc(p.campus_name||'')}</td><td>${esc(p.published_by_name||'')}</td><td>${esc(p.published_at||'')}</td></tr>`).join('')||'<tr><td colspan="5">None</td></tr>'}</table></div></div>`);
    return;
  }
  if(view==='admissionsOps') {
    const apps = await api('/api/admin/admissions');
    const exams = await api('/api/admin/exams/sessions');
    setMain(`
      <div class="page-header"><div><div class="eyebrow">B4</div><h1>Admissions & Exams</h1></div></div>
      <div class="panel-card"><h3>Admission Applications</h3><div class="table-wrap"><table><tr><th>ID</th><th>Name</th><th>Email</th><th>Program</th><th>Status</th><th>Action</th></tr>${apps.applications.map(a=>`<tr><td>${a.id}</td><td>${esc(a.applicant_name)}</td><td>${esc(a.email)}</td><td>${esc(a.program_name||'')}</td><td>${esc(a.status)}</td><td>${a.status!=='converted'?`<button class="btn btn-small" onclick="reviewAdmission(${a.id},'accepted')">Accept</button> <button class="btn btn-small" onclick="convertAdmission(${a.id})">Convert</button>`:''}</td></tr>`).join('')||'<tr><td colspan="6">None</td></tr>'}</table></div><div id="admMsg" class="notice"></div></div>
      <div class="panel-card"><h3>Create Exam Session</h3><form class="form-grid" onsubmit="event.preventDefault();createExamSession()"><label>Campus ID<input id="exCampus" placeholder="1"></label><label>Term<input id="exTerm" value="MO-2026"></label><label>Name<input id="exName" placeholder="End Sem MO-2026"></label><label>Type<input id="exType" value="endsem"></label><div class="full form-actions"><button class="btn btn-primary" type="submit">Create</button></div></form><div id="exMsg" class="notice"></div></div>
      <div class="panel-card"><h3>Exam Sessions</h3><div class="table-wrap"><table><tr><th>ID</th><th>Term</th><th>Name</th><th>Type</th><th>Status</th></tr>${exams.sessions.map(e=>`<tr><td>${e.id}</td><td>${esc(e.term_code)}</td><td>${esc(e.name)}</td><td>${esc(e.exam_type)}</td><td>${esc(e.status)}</td></tr>`).join('')||'<tr><td colspan="5">None</td></tr>'}</table></div></div>`);
    return;
  }
  if(view==='masters') {
    const camps = await api('/api/admin/campuses');
    const depts = await api('/api/admin/departments');
    const progs = await api('/api/admin/programs');
    const batches = await api('/api/admin/batches');
    const jobs = await api('/api/admin/import/jobs');
    setMain(`
      <div class="page-header"><div><div class="eyebrow">B1c</div><h1>Masters & Import</h1><p class="muted">Multi-campus masters and CSV onboarding (real-user provisioning foundation).</p></div></div>
      <div class="panel-card"><h3>Campuses</h3><div class="table-wrap"><table><tr><th>Code</th><th>Name</th><th>City</th><th>Type</th></tr>${camps.campuses.map(c=>`<tr><td>${esc(c.code)}</td><td>${esc(c.name)}</td><td>${esc(c.city||'')}</td><td>${esc(c.type||'')}</td></tr>`).join('')}</table></div></div>
      <div class="panel-card"><h3>Create Department</h3><form class="form-grid" onsubmit="event.preventDefault();createDept()">
        <label>Campus ID<input id="mdCampus" placeholder="1"></label>
        <label>Code<input id="mdCode" placeholder="CSE"></label>
        <label>Name<input id="mdName" placeholder="Computer Science"></label>
        <label class="full">Description<textarea id="mdDesc"></textarea></label>
        <div class="full form-actions"><button class="btn btn-primary" type="submit">Create Dept</button></div>
      </form><div id="mdMsg" class="notice"></div></div>
      <div class="panel-card"><h3>CSV Import (Students/Faculty)</h3>
        <p class="muted small">Headers: student => email,full_name,roll_no,program_code,batch_year,semester,phone | faculty => email,full_name,emp_code,department_code,designation</p>
        <form class="form-grid" onsubmit="event.preventDefault();runImport()">
          <label>Type<select id="imType"><option value="student">student</option><option value="faculty">faculty</option></select></label>
          <label>Campus Code<input id="imCampus" value="MESRA"></label>
          <label class="full">CSV<textarea id="imCsv" rows="6" placeholder="email,full_name,roll_no,program_code,batch_year,semester,phone"></textarea></label>
          <label><span class="muted small">Mode</span><select id="imCommit"><option value="false">Dry-run</option><option value="true">Commit</option></select></label>
          <div class="full form-actions"><button class="btn btn-primary" type="submit">Run Import</button></div>
        </form><div id="imMsg" class="notice"></div></div>
      <div class="panel-card"><h3>Recent Import Jobs</h3><div class="table-wrap"><table><tr><th>ID</th><th>Type</th><th>Campus</th><th>Status</th><th>Summary</th><th>By</th></tr>${jobs.jobs.map(j=>`<tr><td>${j.id}</td><td>${esc(j.type)}</td><td>${esc(j.campus_name||'')}</td><td>${esc(j.status)}</td><td>${esc(j.summary_json||'')}</td><td>${esc(j.created_by_name||'')}</td></tr>`).join('')||'<tr><td colspan="6">No jobs</td></tr>'}</table></div></div>
      <div class="panel-card"><h3>Departments (${depts.departments.length})</h3><div class="table-wrap"><table><tr><th>Campus</th><th>Code</th><th>Name</th></tr>${depts.departments.slice(0,50).map(d=>`<tr><td>${esc(d.campus_name||'')}</td><td>${esc(d.code)}</td><td>${esc(d.name)}</td></tr>`).join('')}</table></div></div>
      <div class="panel-card"><h3>Programs (${progs.programs.length})</h3><div class="table-wrap"><table><tr><th>Campus</th><th>Code</th><th>Name</th><th>Dept</th></tr>${progs.programs.slice(0,50).map(p=>`<tr><td>${esc(p.campus_name||'')}</td><td>${esc(p.code)}</td><td>${esc(p.name)}</td><td>${esc(p.department_name||'')}</td></tr>`).join('')}</table></div></div>
      <div class="panel-card"><h3>Batches (${batches.batches.length})</h3><div class="table-wrap"><table><tr><th>Campus</th><th>Program</th><th>Name</th><th>Years</th></tr>${batches.batches.slice(0,50).map(b=>`<tr><td>${esc(b.campus_name||'')}</td><td>${esc(b.program_name||'')}</td><td>${esc(b.name)}</td><td>${esc(b.start_year||'')}-${esc(b.end_year||'')}</td></tr>`).join('')}</table></div></div>
    `);
    return;
  }
  if(view==='dashboard'){
    const {summary, recentAudit} = await api('/api/admin/summary');
    setMain(`<div class="panel-card"><h2>Admin Dashboard</h2><p class="small">Full access view (admin). All actions are audit-logged.</p></div>
      <div class="kpi-grid">
        <div class="kpi"><div class="v">${summary.users}</div><div class="k">Users</div></div>
        <div class="kpi"><div class="v">${summary.students}</div><div class="k">Students</div></div>
        <div class="kpi"><div class="v">${summary.openGrievances}</div><div class="k">Open Grievances</div></div>
        <div class="kpi"><div class="v">₹${n(summary.feesDue)}</div><div class="k">Fees Due</div></div>
      </div>
      <div class="panel-card"><h3>Recent Audit Log</h3>
        <table><tr><th>Time</th><th>User</th><th>Action</th><th>Entity</th><th>Details</th></tr>
        ${recentAudit.map(a=>`<tr><td>${fmtDate(a.created_at)}</td><td>${esc(a.email||'system')}</td><td>${esc(a.action)}</td><td>${esc(a.entity)} #${esc(a.entity_id||'')}</td><td>${esc(a.details||'')}</td></tr>`).join('') || '<tr><td colspan="5">No audit logs.</td></tr>'}
        </table></div>`);
  }
  if(view==='users'){
    const {users} = await api('/api/admin/users');
    setMain(`<div class="panel-card"><h2>Users (Admin)</h2>
      <table><tr><th>ID</th><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Created</th></tr>
      ${users.map(u=>`<tr><td>${u.id}</td><td>${esc(u.full_name)}</td><td>${esc(u.email)}</td><td><span class="tag">${esc(u.role)}</span></td><td>${esc(u.status)}</td><td>${fmtDate(u.created_at)}</td></tr>`).join('')}</table></div>`);
  }
  if(view==='grievances'){
    const {grievances} = await api('/api/admin/grievances');
    setMain(`<div class="panel-card"><h2>Grievance Queue (Priority-ordered)</h2>
      <p class="small">DSA: ordered by status then priority (1=high) then created time — a priority-queue style triage view.</p>
      <div id="gaMsg"></div>
      <table><tr><th>ID</th><th>User</th><th>Subject</th><th>Category</th><th>Priority</th><th>Status</th><th>Action</th></tr>
      ${grievances.map(g=>`<tr><td>#${g.id}</td><td>${esc(g.full_name)}<div class="small">${esc(g.email)}</div></td><td>${esc(g.subject)}<div class="small">${esc(g.description).slice(0,80)}</div></td><td>${esc(g.category)}</td><td>P${g.priority}</td><td><span class="pill ${esc(g.status)}">${esc(g.status)}</span></td>
      <td><button class="btn small outline" onclick="promptGrievanceAction(${g.id},'${esc(g.status)}',${g.priority})">Update</button></td></tr>`).join('') || '<tr><td colspan="7">No grievances.</td></tr>'}
      </table></div>`);
  }
  if(view==='postNotice'){
    setMain(`<div class="panel-card"><h2>Post Notice (AI-assisted categorization)</h2>
      <p class="small">If category/priority are left blank, server auto-classifies using rule-based AI automation.</p>
      <div id="nMsg"></div>
      <label>Title</label><input id="nTitle" placeholder="Notice title"/>
      <label>Body</label><textarea id="nBody" rows="4" placeholder="Notice body"></textarea>
      <div class="form-row">
        <div><label>Category (optional)</label><select id="nCat"><option value="">Auto-detect</option><option>academic</option><option>exam</option><option>fee</option><option>placement</option><option>general</option></select></div>
        <div><label>Priority (optional)</label><select id="nPr"><option value="">Auto-detect</option><option>normal</option><option>high</option><option>low</option></select></div>
      </div>
      <div style="margin-top:10px"><button class="btn" onclick="submitNotice()">Publish Notice</button></div>
    </div>`);
  }
  if(view==='payments'){
    const {payments} = await api('/api/admin/payments');
    setMain(`<div class="panel-card"><h2>Payments (Admin)</h2>
      <table><tr><th>Time</th><th>Student</th><th>Roll</th><th>Term</th><th>Amount</th><th>Method</th><th>Txn</th></tr>
      ${payments.map(p=>`<tr><td>${fmtDate(p.paid_at)}</td><td>${esc(p.full_name)}</td><td>${esc(p.roll_no)}</td><td>${esc(p.term)}</td><td>₹${n(p.amount)}</td><td>${esc(p.method)}</td><td>${esc(p.txn_ref)}</td></tr>`).join('') || '<tr><td colspan="7">No payments.</td></tr>'}
      </table></div>`);
  }
  if(view==='assistant') return renderAssistant();
}

async function promptGrievanceAction(id, status, priority){
  const action_note = prompt('Action note / resolution comment:','Reviewed and actioned.');
  if(!action_note) return;
  const new_status = prompt('New status (open/in_progress/resolved/closed):', status) || status;
  const pr = Number(prompt('Priority (1=high,2=med,3=low):', String(priority)) || priority);
  try{ await api(`/api/admin/grievances/${id}/action`,{method:'POST',body:JSON.stringify({action_note,new_status,priority:pr})}); showMsg('gaMsg','Grievance updated.','ok'); loadView('grievances'); }
  catch(e){ showMsg('gaMsg',e.message,'err'); }
}
async function submitNotice(){
  const body={ title:document.getElementById('nTitle').value.trim(), body:document.getElementById('nBody').value.trim(), category:document.getElementById('nCat').value||undefined, priority:document.getElementById('nPr').value||undefined };
  if(!body.title||!body.body) return showMsg('nMsg','Title and body required.','err');
  try{ const r=await api('/api/admin/notices',{method:'POST',body:JSON.stringify(body)}); showMsg('nMsg',`Notice published. Auto-classified as ${r.auto.category}/${r.auto.priority}.`,'ok'); document.getElementById('nTitle').value=''; document.getElementById('nBody').value=''; }
  catch(e){ showMsg('nMsg',e.message,'err'); }
}

// ---------- AI Assistant ----------
function renderAssistant(){
  setMain(`<div class="panel-card"><h2>BIT Assist (AI Automation)</h2>
    <p class="small">Local rule-based assistant for admissions/ERP/fees/exams/hostel/placements/library. No external API keys or secrets used.</p>
    <div id="chatBox" class="chat-box"><div class="chat-msg bot">Hi ${esc(currentUser.full_name)}. Ask me about admissions, ERP login, fees, attendance, results, hostel, placements, or contacts.</div></div>
    <div class="toolbar"><input id="chatInput" placeholder="Ask a question..." onkeydown="if(event.key==='Enter'){sendChat();}" /><button class="btn small" onclick="sendChat()">Send</button></div>
    <div class="small">Examples: "How do I check attendance?" • "ERP login issue" • "Fee payment status" • "Placement drives"</div>
  </div>`);
}
async function sendChat(){
  const input = document.getElementById('chatInput');
  const msg = input.value.trim(); if(!msg) return;
  const box = document.getElementById('chatBox');
  box.innerHTML += `<div class="chat-msg user">${esc(msg)}</div>`;
  input.value='';
  try{
    const r = await api('/api/ai/chat',{method:'POST',body:JSON.stringify({message:msg})});
    box.innerHTML += `<div class="chat-msg bot">${esc(r.answer)}<div class="small" style="margin-top:6px">confidence: ${r.confidence} • source: ${esc(r.source)}</div></div>`;
  }catch(e){ box.innerHTML += `<div class="chat-msg bot">Error: ${esc(e.message)}</div>`; }
  box.scrollTop = box.scrollHeight;
}

function dayName(d){ return ({1:'Mon',2:'Tue',3:'Wed',4:'Thu',5:'Fri',6:'Sat',7:'Sun'})[d] || '-'; }
function n(v){ return Number(v||0).toLocaleString('en-IN'); }

init();


async function createDept(){
  try{
    const body={campus_id:Number(document.getElementById('mdCampus').value||0)||null, code:document.getElementById('mdCode').value.trim(), name:document.getElementById('mdName').value.trim(), description:document.getElementById('mdDesc').value.trim()};
    await api('/api/admin/departments',{method:'POST',body:JSON.stringify(body)});
    showMsg('mdMsg','Department created.','ok'); loadView('masters');
  }catch(e){ showMsg('mdMsg',e.message,'err'); }
}
async function runImport(){
  try{
    const body={type:document.getElementById('imType').value, campus_code:document.getElementById('imCampus').value.trim(), csv:document.getElementById('imCsv').value, commit:document.getElementById('imCommit').value==='true'};
    const r = await api('/api/admin/import/users',{method:'POST',body:JSON.stringify(body)});
    showMsg('imMsg', `${r.dry_run?'Dry-run':'Committed'}: ok=${r.ok}, failed=${r.failed}. ${r.errors?.length? 'Errors: '+r.errors.map(e=>`row ${e.row}: ${e.error}`).join('; '):''}`, r.failed? 'err':'ok');
    if(r.dry_run===false) loadView('masters');
  }catch(e){ showMsg('imMsg',e.message,'err'); }
}


async function registerOffering(offering_id){
  try{
    const r = await api('/api/student/register',{method:'POST',body:JSON.stringify({offering_id})});
    showMsg('regMsg','Registered successfully.','ok'); loadView('enrollments');
  }catch(e){ showMsg('regMsg',e.message,'err'); }
}


async function createWindow(){
  try{ await api('/api/admin/registration-windows',{method:'POST',body:JSON.stringify({campus_id:Number(document.getElementById('rwCampus').value||0)||null,term_code:document.getElementById('rwTerm').value.trim(),start_at:document.getElementById('rwStart').value,end_at:document.getElementById('rwEnd').value,status:'open'})}); showMsg('rwMsg','Window created.','ok'); loadView('academicsOps'); }catch(e){ showMsg('rwMsg',e.message,'err'); }
}
async function reviewAddDrop(request_id,decision){
  try{ await api('/api/admin/add-drop/review',{method:'POST',body:JSON.stringify({request_id,decision})}); showMsg('adMsg','Updated.','ok'); loadView('academicsOps'); }catch(e){ showMsg('adMsg',e.message,'err'); }
}
async function publishResults(){
  try{ await api('/api/admin/results/publish',{method:'POST',body:JSON.stringify({term_code:document.getElementById('pubTerm').value.trim(),campus_id:Number(document.getElementById('pubCampus').value||0)||null,note:document.getElementById('pubNote').value.trim()})}); showMsg('pubMsg','Published.','ok'); loadView('academicsOps'); }catch(e){ showMsg('pubMsg',e.message,'err'); }
}
async function reviewAdmission(application_id,status){
  try{ await api('/api/admin/admissions/review',{method:'POST',body:JSON.stringify({application_id,status})}); showMsg('admMsg','Updated.','ok'); loadView('admissionsOps'); }catch(e){ showMsg('admMsg',e.message,'err'); }
}
async function convertAdmission(application_id){
  try{ const r=await api('/api/admin/admissions/convert',{method:'POST',body:JSON.stringify({application_id})}); showMsg('admMsg','Converted. Temp password: '+(r.temp_password||'(set)'), 'ok'); loadView('admissionsOps'); }catch(e){ showMsg('admMsg',e.message,'err'); }
}
async function createExamSession(){
  try{ await api('/api/admin/exams/sessions',{method:'POST',body:JSON.stringify({campus_id:Number(document.getElementById('exCampus').value||0)||null,term_code:document.getElementById('exTerm').value.trim(),name:document.getElementById('exName').value.trim(),exam_type:document.getElementById('exType').value.trim()})}); showMsg('exMsg','Created.','ok'); loadView('admissionsOps'); }catch(e){ showMsg('exMsg',e.message,'err'); }
}


async function createRequest(){
  try{ await api('/api/student/requests',{method:'POST',body:JSON.stringify({type:document.getElementById('reqType').value.trim(),title:document.getElementById('reqTitle').value.trim(),description:document.getElementById('reqDesc').value.trim()})}); showMsg('reqMsg','Submitted.','ok'); loadView('requests'); }catch(e){ showMsg('reqMsg',e.message,'err'); }
}
async function submitExamForm(){
  try{ await api('/api/student/exam-forms',{method:'POST',body:JSON.stringify({exam_session_id:Number(document.getElementById('examSessionId').value)})}); showMsg('examMsg','Submitted.','ok'); loadView('exams'); }catch(e){ showMsg('examMsg',e.message,'err'); }
}
async function createHr(){ try{ await api('/api/admin/hr',{method:'POST',body:JSON.stringify({employee_code:val('hr_code'),designation:val('hr_desig'),department_name:val('hr_dept')})}); showMsg('hrMsg','Employee added.','ok'); loadView('hr'); }catch(e){ showMsg('hrMsg',e.message,'err'); } }
async function createInv(){ try{ await api('/api/admin/inventory',{method:'POST',body:JSON.stringify({name:val('inv_name'),category:val('inv_cat'),qty:Number(val('inv_qty')||0),location:val('inv_loc')})}); showMsg('invMsg','Item added.','ok'); loadView('inventory'); }catch(e){ showMsg('invMsg',e.message,'err'); } }
async function createResearch(){ try{ await api('/api/admin/research',{method:'POST',body:JSON.stringify({title:val('res_title'),pi_name:val('res_pi'),funding_agency:val('res_fund')})}); showMsg('resMsg','Project added.','ok'); loadView('research'); }catch(e){ showMsg('resMsg',e.message,'err'); } }
async function createAlumni(){ try{ await api('/api/admin/alumni',{method:'POST',body:JSON.stringify({name:val('al_name'),batch_year:Number(val('al_batch')||0)||null,program:val('al_prog'),email:val('al_email'),current_org:val('al_org')})}); showMsg('alMsg','Alumni added.','ok'); loadView('alumni'); }catch(e){ showMsg('alMsg',e.message,'err'); } }
async function payInvoice(invoiceId){ try{ const r = await api("/api/student/payments/initiate",{method:"POST",body:JSON.stringify({invoice_id:invoiceId,method:"mock-gateway"})}); showMsg("payMsg",`Payment successful. Txn: ${r.txn_ref} Amount: Rs ${n(r.amount)}`,"ok"); loadView("fees"); }catch(e){ showMsg("payMsg",e.message,"err"); } }
function printReceipt(txn, term, amount, paidAt){
  const w = window.open('', '_blank');
  if(!w) return;
  w.document.write(`<html><head><title>Receipt ${txn}</title><style>body{font-family:Arial,sans-serif;padding:40px;color:#17212b} .box{max-width:720px;margin:0 auto;border:1px solid #ddd;border-radius:12px;padding:28px} h1{color:#7a1f2b;margin:0 0 6px} table{width:100%;border-collapse:collapse;margin-top:16px} td{padding:10px;border-bottom:1px solid #eee}</style></head><body><div class="box"><h1>BIT Mesra - Fee Receipt</h1><p>Unified ERP Portal</p><table><tr><td><strong>Transaction Ref</strong></td><td>${txn}</td></tr><tr><td><strong>Term</strong></td><td>${term}</td></tr><tr><td><strong>Amount</strong></td><td>Rs ${amount}</td></tr><tr><td><strong>Paid At</strong></td><td>${paidAt||'-'}</td></tr><tr><td><strong>Status</strong></td><td>SUCCESS</td></tr></table><p style="margin-top:20px;color:#666;font-size:12px">Computer-generated receipt (demo).</p></div><script>window.print()</script></body></html>`);
  w.document.close();
}
async function uploadDoc(){
  try{
    const f = document.getElementById('docFile').files[0];
    if(!f) throw new Error('Select a file');
    const title = document.getElementById('docTitle').value || f.name;
    const b64 = await new Promise((res,rej)=>{ const r=new FileReader(); r.onload=()=>res(String(r.result).split(',')[1]||''); r.onerror=()=>rej(new Error('read failed')); r.readAsDataURL(f); });
    await api('/api/documents/upload',{method:'POST', body: JSON.stringify({title, filename:f.name, mime_type:f.type||'application/octet-stream', data_base64:b64})});
    showMsg('docMsg','Document uploaded.','ok'); loadView('documents');
  }catch(e){ showMsg('docMsg',e.message,'err'); }
}
