function isGlobal(user){ return ['ADMIN','SUPER_ADMIN'].includes(user?.role); }
function sameCampus(user,campusId){ if(campusId==null) return isGlobal(user); return isGlobal(user) || Number(user?.campus_id)===Number(campusId); }
function sameUser(user, userId){ return Number(user?.id)===Number(userId); }

const RULES = {
  'public:read': () => true,
  'admin:global': (u) => isGlobal(u),
  'campus:read': (u,r) => isGlobal(u) || (u && sameCampus(u,r.campus_id)),
  'campus:write': (u,r) => isGlobal(u) || (['CAMPUS_ADMIN','ACADEMIC_ADMIN','EXAM_ADMIN','ADMISSION_ADMIN','ACCOUNTS_ADMIN','DEPT_ADMIN'].includes(u.role) && sameCampus(u,r.campus_id)),
  'student:self': (u,r) => u?.role==='STUDENT' && sameUser(u,r.user_id),
  'faculty:self': (u,r) => u?.role==='FACULTY' && sameUser(u,r.user_id),
};

function can(user, action, resource={}){
  const rule = RULES[action];
  if(!rule) return false; // deny by default
  return !!rule(user, resource);
}
module.exports = { can, isGlobal, sameCampus };
