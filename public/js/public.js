async function api(path) {
  const res = await fetch(path);
  return res.json();
}
function esc(s){ return String(s??'').replace(/[&<>"']/g, c=>({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c])); }

async function loadStats(){
  try{
    const {stats} = await api('/api/public/stats');
    const map = {stStudents:stats.students, stFaculty:stats.faculty, stDepts:stats.departments, stCourses:stats.courses, stNotices:stats.notices, stDrives:stats.openDrives};
    for (const [id,v] of Object.entries(map)) { const el=document.getElementById(id); if(el) el.textContent=v; }
  }catch(e){}
}
async function loadDepartments(){
  const el = document.getElementById('deptCards'); if(!el) return;
  try{
    const {departments} = await api('/api/public/departments');
    el.innerHTML = departments.map(d=>`<div class="card"><h3>${esc(d.name)}</h3><p>${esc(d.description||'')}</p><p class="small" style="margin-top:10px"><span class="tag">${esc(d.code)}</span> ${d.program_count} programs • ${d.course_count} courses</p></div>`).join('') || '<div class="card"><p>No departments.</p></div>';
  }catch(e){ el.innerHTML='<div class="card"><p>Unable to load departments.</p></div>'; }
}
async function loadNotices(){
  const el = document.getElementById('noticeList'); if(!el) return;
  try{
    const {notices} = await api('/api/public/notices');
    el.innerHTML = notices.slice(0,6).map(n=>`<div class="notice"><div><span class="tag ${esc(n.category)}">${esc(n.category)}</span><strong>${esc(n.title)}</strong></div><div class="small" style="margin-top:4px">${esc(n.body).slice(0,140)}${n.body.length>140?'...':''}</div><div class="meta">${new Date(n.published_at+'Z').toLocaleString()} • Priority: ${esc(n.priority)}</div></div>`).join('') || '<p>No notices.</p>';
  }catch(e){ el.innerHTML='<p>Unable to load notices.</p>'; }
}
async function loadDrives(){
  const el = document.getElementById('driveList'); if(!el) return;
  try{
    const {drives} = await api('/api/placements/drives');
    el.innerHTML = drives.map(d=>`<div class="notice"><div><strong>${esc(d.company_name)}</strong> — ${esc(d.title)}</div><div class="small">${esc(d.role||'Role TBA')} • ${d.ctc_lpa?esc(d.ctc_lpa)+' LPA':'CTC TBA'} • ${esc(d.eligible_program||'') } </div><div class="meta">Date: ${esc(d.drive_date||'TBA')} • Status: <span class="pill ${esc(d.status)}">${esc(d.status)}</span></div></div>`).join('') || '<p>No drives.</p>';
  }catch(e){ el.innerHTML='<p>Unable to load drives.</p>'; }
}
let searchTimer;
function doSearch(q){
  clearTimeout(searchTimer);
  const el = document.getElementById('searchResults');
  if(!q || q.trim().length<1){ el.textContent='Type to search.'; return; }
  searchTimer = setTimeout(async ()=>{
    try{
      const {results, strategy} = await api('/api/public/search?q='+encodeURIComponent(q.trim()));
      if(!results.length){ el.innerHTML = '<span class="small">No matches.</span>'; return; }
      el.innerHTML = `<div class="small" style="margin-bottom:6px">Strategy: ${esc(strategy)} (DSA)</div>` + results.map(r=>`<div style="padding:6px 0;border-bottom:1px solid #eee"><span class="tag">${esc(r.type)}</span> <strong>${esc(r.code)}</strong> — ${esc(r.name)}</div>`).join('');
    }catch(e){ el.textContent='Search error.'; }
  }, 200);
}
loadStats(); loadDepartments(); loadNotices(); loadDrives();
