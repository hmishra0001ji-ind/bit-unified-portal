const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DB_PATH = path.join(__dirname, '..', '..', 'data.sqlite');
const SCHEMA_PATH = path.join(__dirname, '..', '..', 'sql', 'schema.sql');

let db;

function getDb() {
  if (!db) {
    db = new DatabaseSync(DB_PATH);
    db.exec('PRAGMA foreign_keys = ON;');
  }
  return db;
}

function initDb() {
  const db = getDb();
  const schema = fs.readFileSync(SCHEMA_PATH, 'utf8');
  db.exec(schema);
  migrateDb(db);
  try { db.prepare("INSERT OR IGNORE INTO schema_migrations(id) VALUES ('baseline_v1')").run(); } catch {}
  seedIfEmpty(db);
  return db;
}

function hasColumn(db, table, col) {
  return db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === col);
}
function addColumnIfMissing(db, table, col, defSql) {
  if (!hasColumn(db, table, col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${defSql}`);
}

function migrateDb(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      csrf_token TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL,
      revoked_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE TABLE IF NOT EXISTS campuses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      city TEXT,
      state TEXT,
      type TEXT DEFAULT 'off-campus',
      website_url TEXT,
      active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS academic_terms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      start_date TEXT,
      end_date TEXT,
      status TEXT NOT NULL DEFAULT 'planned' CHECK(status IN ('planned','active','closed'))
    );
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS permissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      description TEXT
    );
    CREATE TABLE IF NOT EXISTS role_permissions (
      role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
      permission_id INTEGER NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
      PRIMARY KEY(role_id, permission_id)
    );
    CREATE TABLE IF NOT EXISTS user_role_scopes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role_id INTEGER NOT NULL REFERENCES roles(id),
      campus_id INTEGER REFERENCES campuses(id),
      department_id INTEGER REFERENCES departments(id),
      program_id INTEGER REFERENCES programs(id),
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campus_id INTEGER REFERENCES campuses(id),
      program_id INTEGER REFERENCES programs(id),
      name TEXT NOT NULL,
      start_year INTEGER,
      end_year INTEGER,
      active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS import_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campus_id INTEGER REFERENCES campuses(id),
      type TEXT NOT NULL,
      file_name TEXT,
      status TEXT NOT NULL DEFAULT 'dry_run' CHECK(status IN ('dry_run','committed','failed')),
      summary_json TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS import_rows (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL REFERENCES import_jobs(id) ON DELETE CASCADE,
      row_no INTEGER NOT NULL,
      status TEXT NOT NULL,
      error TEXT,
      payload_json TEXT
    );
    CREATE TABLE IF NOT EXISTS invitations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token TEXT NOT NULL UNIQUE,
      purpose TEXT NOT NULL DEFAULT 'invite',
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS password_resets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id);
    CREATE INDEX IF NOT EXISTS idx_password_resets_hash ON password_resets(token_hash);
    CREATE TABLE IF NOT EXISTS hr_employees (
      id INTEGER PRIMARY KEY AUTOINCREMENT, campus_id INTEGER REFERENCES campuses(id), user_id INTEGER REFERENCES users(id),
      employee_code TEXT UNIQUE, designation TEXT, department_name TEXT, status TEXT DEFAULT 'active', created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS inventory_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT, campus_id INTEGER REFERENCES campuses(id), name TEXT NOT NULL, category TEXT, qty INTEGER DEFAULT 0, location TEXT, status TEXT DEFAULT 'active', created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS research_projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT, campus_id INTEGER REFERENCES campuses(id), title TEXT NOT NULL, pi_name TEXT, funding_agency TEXT, status TEXT DEFAULT 'active', created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS alumni (
      id INTEGER PRIMARY KEY AUTOINCREMENT, campus_id INTEGER REFERENCES campuses(id), student_id INTEGER REFERENCES students(id), name TEXT NOT NULL, batch_year INTEGER, program TEXT, email TEXT, current_org TEXT, status TEXT DEFAULT 'active', created_at TEXT DEFAULT (datetime('now'))
    );
    -- Universal org model (data-driven)
    CREATE TABLE IF NOT EXISTS organizations (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE, name TEXT NOT NULL, type TEXT DEFAULT 'university', active INTEGER DEFAULT 1);
    CREATE TABLE IF NOT EXISTS org_groups (id INTEGER PRIMARY KEY AUTOINCREMENT, organization_id INTEGER REFERENCES organizations(id), name TEXT NOT NULL, active INTEGER DEFAULT 1);
    CREATE TABLE IF NOT EXISTS business_units (id INTEGER PRIMARY KEY AUTOINCREMENT, organization_id INTEGER REFERENCES organizations(id), name TEXT NOT NULL, active INTEGER DEFAULT 1);
    CREATE TABLE IF NOT EXISTS divisions (id INTEGER PRIMARY KEY AUTOINCREMENT, campus_id INTEGER REFERENCES campuses(id), name TEXT NOT NULL, active INTEGER DEFAULT 1);
    CREATE TABLE IF NOT EXISTS teams (id INTEGER PRIMARY KEY AUTOINCREMENT, division_id INTEGER REFERENCES divisions(id), name TEXT NOT NULL, active INTEGER DEFAULT 1);
    -- Workflow engine (configurable)
    CREATE TABLE IF NOT EXISTS workflows (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE, name TEXT NOT NULL, entity_type TEXT, active INTEGER DEFAULT 1);
    CREATE TABLE IF NOT EXISTS workflow_steps (id INTEGER PRIMARY KEY AUTOINCREMENT, workflow_id INTEGER REFERENCES workflows(id), step_order INTEGER, name TEXT, role_name TEXT, active INTEGER DEFAULT 1);
    CREATE TABLE IF NOT EXISTS workflow_states (id INTEGER PRIMARY KEY AUTOINCREMENT, workflow_id INTEGER REFERENCES workflows(id), code TEXT, name TEXT);
    CREATE TABLE IF NOT EXISTS workflow_actions (id INTEGER PRIMARY KEY AUTOINCREMENT, workflow_id INTEGER REFERENCES workflows(id), name TEXT, from_state TEXT, to_state TEXT);
    CREATE TABLE IF NOT EXISTS workflow_approvals (id INTEGER PRIMARY KEY AUTOINCREMENT, workflow_id INTEGER REFERENCES workflows(id), entity_type TEXT, entity_id INTEGER, step_order INTEGER, status TEXT DEFAULT 'pending', actor_user_id INTEGER, note TEXT, created_at TEXT DEFAULT (datetime('now')));
    -- Form engine
    CREATE TABLE IF NOT EXISTS forms (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE, name TEXT NOT NULL, entity_type TEXT, active INTEGER DEFAULT 1);
    CREATE TABLE IF NOT EXISTS form_fields (id INTEGER PRIMARY KEY AUTOINCREMENT, form_id INTEGER REFERENCES forms(id), field_key TEXT, label TEXT, field_type TEXT, required INTEGER DEFAULT 0, config_json TEXT);
    CREATE TABLE IF NOT EXISTS form_submissions (id INTEGER PRIMARY KEY AUTOINCREMENT, form_id INTEGER REFERENCES forms(id), entity_id INTEGER, submitted_by INTEGER, data_json TEXT, created_at TEXT DEFAULT (datetime('now')));
    -- Report engine
    CREATE TABLE IF NOT EXISTS reports (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE, name TEXT NOT NULL, dataset TEXT, config_json TEXT, active INTEGER DEFAULT 1);
    CREATE TABLE IF NOT EXISTS report_widgets (id INTEGER PRIMARY KEY AUTOINCREMENT, report_id INTEGER REFERENCES reports(id), name TEXT, widget_type TEXT, config_json TEXT);
    -- Multi-tenant
    CREATE TABLE IF NOT EXISTS tenants (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE, name TEXT NOT NULL, status TEXT DEFAULT 'active', created_at TEXT DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS tenant_settings (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER REFERENCES tenants(id), key TEXT NOT NULL, value_json TEXT, UNIQUE(tenant_id,key));
    -- Config engine
    CREATE TABLE IF NOT EXISTS system_settings (key TEXT PRIMARY KEY, value_json TEXT);
    CREATE TABLE IF NOT EXISTS module_settings (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER REFERENCES tenants(id), module_code TEXT, enabled INTEGER DEFAULT 1, config_json TEXT);
    CREATE TABLE IF NOT EXISTS feature_flags (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER REFERENCES tenants(id), flag_key TEXT NOT NULL, enabled INTEGER DEFAULT 0, config_json TEXT, UNIQUE(tenant_id,flag_key));
    -- Workflow 2.0
    CREATE TABLE IF NOT EXISTS workflow_versions (id INTEGER PRIMARY KEY AUTOINCREMENT, workflow_id INTEGER REFERENCES workflows(id), version INTEGER, status TEXT DEFAULT 'draft', created_at TEXT DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS workflow_conditions (id INTEGER PRIMARY KEY AUTOINCREMENT, workflow_step_id INTEGER REFERENCES workflow_steps(id), expression_json TEXT);
    -- Metadata engine
    CREATE TABLE IF NOT EXISTS meta_entities (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE, name TEXT, config_json TEXT);
    CREATE TABLE IF NOT EXISTS meta_fields (id INTEGER PRIMARY KEY AUTOINCREMENT, entity_id INTEGER REFERENCES meta_entities(id), field_key TEXT, field_type TEXT, config_json TEXT);
    CREATE TABLE IF NOT EXISTS meta_relations (id INTEGER PRIMARY KEY AUTOINCREMENT, from_entity_id INTEGER REFERENCES meta_entities(id), to_entity_id INTEGER REFERENCES meta_entities(id), relation_type TEXT, config_json TEXT);
    -- Notifications
    CREATE TABLE IF NOT EXISTS notification_templates (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE, channel TEXT, subject TEXT, body_template TEXT, active INTEGER DEFAULT 1);
    CREATE TABLE IF NOT EXISTS notification_queue (id INTEGER PRIMARY KEY AUTOINCREMENT, template_code TEXT, channel TEXT, recipient TEXT, payload_json TEXT, status TEXT DEFAULT 'pending', created_at TEXT DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS notification_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, queue_id INTEGER, channel TEXT, recipient TEXT, status TEXT, error TEXT, created_at TEXT DEFAULT (datetime('now')));
    -- DMS
    CREATE TABLE IF NOT EXISTS document_types (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE, name TEXT);
    CREATE TABLE IF NOT EXISTS documents (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER REFERENCES tenants(id), owner_user_id INTEGER REFERENCES users(id), document_type_id INTEGER REFERENCES document_types(id), title TEXT, storage_key TEXT, mime_type TEXT, size_bytes INTEGER, created_at TEXT DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS document_versions (id INTEGER PRIMARY KEY AUTOINCREMENT, document_id INTEGER REFERENCES documents(id), version INTEGER, storage_key TEXT, created_at TEXT DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS document_access (id INTEGER PRIMARY KEY AUTOINCREMENT, document_id INTEGER REFERENCES documents(id), user_id INTEGER REFERENCES users(id), permission TEXT);
    -- Timetable
    CREATE TABLE IF NOT EXISTS rooms (id INTEGER PRIMARY KEY AUTOINCREMENT, campus_id INTEGER REFERENCES campuses(id), code TEXT, name TEXT, capacity INTEGER);
    CREATE TABLE IF NOT EXISTS timetable_slots (id INTEGER PRIMARY KEY AUTOINCREMENT, offering_id INTEGER REFERENCES course_offerings(id), room_id INTEGER REFERENCES rooms(id), day_of_week INTEGER, start_hour INTEGER, end_hour INTEGER);
    CREATE TABLE IF NOT EXISTS calendar_events (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER REFERENCES tenants(id), title TEXT, event_type TEXT, start_at TEXT, end_at TEXT, config_json TEXT);
    -- Events
    CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER REFERENCES tenants(id), campus_id INTEGER REFERENCES campuses(id), title TEXT, event_type TEXT, start_at TEXT, end_at TEXT, status TEXT DEFAULT 'planned');
    CREATE TABLE IF NOT EXISTS event_registrations (id INTEGER PRIMARY KEY AUTOINCREMENT, event_id INTEGER REFERENCES events(id), user_id INTEGER REFERENCES users(id), status TEXT DEFAULT 'registered', created_at TEXT DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS event_attendance (id INTEGER PRIMARY KEY AUTOINCREMENT, event_id INTEGER REFERENCES events(id), user_id INTEGER REFERENCES users(id), attended INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS event_certificates (id INTEGER PRIMARY KEY AUTOINCREMENT, event_id INTEGER REFERENCES events(id), user_id INTEGER REFERENCES users(id), certificate_url TEXT);
    CREATE TABLE IF NOT EXISTS event_sponsors (id INTEGER PRIMARY KEY AUTOINCREMENT, event_id INTEGER REFERENCES events(id), name TEXT, amount REAL);
    -- Alumni extended
    CREATE TABLE IF NOT EXISTS alumni_jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, alumni_id INTEGER REFERENCES alumni(id), title TEXT, company TEXT, posted_at TEXT DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS alumni_donations (id INTEGER PRIMARY KEY AUTOINCREMENT, alumni_id INTEGER REFERENCES alumni(id), amount REAL, donated_at TEXT DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS alumni_mentorships (id INTEGER PRIMARY KEY AUTOINCREMENT, alumni_id INTEGER REFERENCES alumni(id), student_id INTEGER REFERENCES students(id), status TEXT DEFAULT 'active');
    -- BI
    CREATE TABLE IF NOT EXISTS bi_datasets (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE, name TEXT, query_sql TEXT, config_json TEXT);
    CREATE TABLE IF NOT EXISTS bi_dashboards (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE, name TEXT, config_json TEXT);
    CREATE TABLE IF NOT EXISTS bi_widgets (id INTEGER PRIMARY KEY AUTOINCREMENT, dashboard_id INTEGER REFERENCES bi_dashboards(id), name TEXT, widget_type TEXT, config_json TEXT);
    CREATE TABLE IF NOT EXISTS bi_metrics (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE, name TEXT, formula_json TEXT);
    -- Search platform
    CREATE TABLE IF NOT EXISTS search_documents (id INTEGER PRIMARY KEY AUTOINCREMENT, entity_type TEXT, entity_id INTEGER, title TEXT, content TEXT, campus_id INTEGER, updated_at TEXT DEFAULT (datetime('now')));
    -- Plugin marketplace
    CREATE TABLE IF NOT EXISTS plugins (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE, name TEXT, version TEXT, enabled INTEGER DEFAULT 0, config_json TEXT);
    CREATE TABLE IF NOT EXISTS plugin_extensions (id INTEGER PRIMARY KEY AUTOINCREMENT, plugin_id INTEGER REFERENCES plugins(id), extension_point TEXT, config_json TEXT);
    -- AI layer
    CREATE TABLE IF NOT EXISTS ai_agents (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE, name TEXT, config_json TEXT, active INTEGER DEFAULT 1);
    CREATE TABLE IF NOT EXISTS ai_memory (id INTEGER PRIMARY KEY AUTOINCREMENT, agent_id INTEGER REFERENCES ai_agents(id), user_id INTEGER REFERENCES users(id), memory_json TEXT, updated_at TEXT DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS ai_prompts (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE, template TEXT, config_json TEXT);
    CREATE TABLE IF NOT EXISTS ai_workflows (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, config_json TEXT, active INTEGER DEFAULT 1);
    CREATE TABLE IF NOT EXISTS ai_actions (id INTEGER PRIMARY KEY AUTOINCREMENT, workflow_id INTEGER REFERENCES ai_workflows(id), action_type TEXT, config_json TEXT);

    -- seed default config records (data-driven foundation)
    INSERT OR IGNORE INTO tenants(id,code,name,status) VALUES (1,'bit-default','BIT Default Tenant','active');
    INSERT OR IGNORE INTO organizations(id,code,name,type,active) VALUES (1,'BIT','Birla Institute of Technology','university',1);
    INSERT OR IGNORE INTO feature_flags(id,tenant_id,flag_key,enabled,config_json) VALUES (1,1,'multi_campus',1,'{}'),(2,1,'hostel_module',1,'{}'),(3,1,'placement_module',1,'{}');
    INSERT OR IGNORE INTO plugins(id,code,name,version,enabled,config_json) VALUES (1,'hostel','Hostel Plugin','1.0.0',1,'{}'),(2,'library','Library Plugin','1.0.0',1,'{}'),(3,'exam','Examination Plugin','1.0.0',1,'{}');
    INSERT OR IGNORE INTO workflows(id,code,name,entity_type,active) VALUES (1,'admission_approval','Admission Approval','admission_application',1);
    INSERT OR IGNORE INTO workflow_steps(id,workflow_id,step_order,name,role_name,active) VALUES (1,1,1,'Review','ADMISSION_ADMIN',1),(2,1,2,'Approve','ADMIN',1);
    INSERT OR IGNORE INTO forms(id,code,name,entity_type,active) VALUES (1,'admission_form','Admission Form','admission_application',1);
    INSERT OR IGNORE INTO reports(id,code,name,dataset,config_json,active) VALUES (1,'admissions_summary','Admissions Summary','admission_applications','{}',1);

    CREATE TABLE IF NOT EXISTS password_resets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS registration_windows (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campus_id INTEGER REFERENCES campuses(id),
      term_code TEXT NOT NULL,
      start_at TEXT NOT NULL,
      end_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed')),
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS add_drop_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      offering_id INTEGER NOT NULL REFERENCES course_offerings(id) ON DELETE CASCADE,
      action TEXT NOT NULL CHECK(action IN ('add','drop')),
      reason TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
      reviewed_by INTEGER REFERENCES users(id),
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS attendance_locks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      offering_id INTEGER NOT NULL REFERENCES course_offerings(id) ON DELETE CASCADE,
      att_date TEXT NOT NULL,
      locked_by INTEGER REFERENCES users(id),
      locked_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(offering_id, att_date)
    );
    CREATE TABLE IF NOT EXISTS assessment_locks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      offering_id INTEGER NOT NULL REFERENCES course_offerings(id) ON DELETE CASCADE,
      component TEXT NOT NULL,
      locked_by INTEGER REFERENCES users(id),
      locked_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(offering_id, component)
    );
    CREATE TABLE IF NOT EXISTS result_publications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      term_code TEXT NOT NULL,
      campus_id INTEGER REFERENCES campuses(id),
      published_by INTEGER REFERENCES users(id),
      published_at TEXT NOT NULL DEFAULT (datetime('now')),
      note TEXT
    );
    CREATE TABLE IF NOT EXISTS service_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campus_id INTEGER REFERENCES campuses(id),
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','in_progress','resolved','closed','rejected')),
      assigned_to INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS fee_structures (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campus_id INTEGER REFERENCES campuses(id),
      program_id INTEGER REFERENCES programs(id),
      term_code TEXT NOT NULL,
      head TEXT NOT NULL,
      amount REAL NOT NULL,
      category TEXT DEFAULT 'general'
    );
    CREATE TABLE IF NOT EXISTS refunds (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id INTEGER NOT NULL REFERENCES fee_invoices(id),
      amount REAL NOT NULL,
      reason TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','paid','rejected')),
      requested_by INTEGER REFERENCES users(id),
      approved_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS admission_applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campus_id INTEGER REFERENCES campuses(id),
      program_id INTEGER REFERENCES programs(id),
      applicant_name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT,
      status TEXT NOT NULL DEFAULT 'submitted' CHECK(status IN ('submitted','under_review','accepted','rejected','converted')),
      score REAL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS exam_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campus_id INTEGER REFERENCES campuses(id),
      term_code TEXT NOT NULL,
      name TEXT NOT NULL,
      exam_type TEXT NOT NULL DEFAULT 'endsem',
      status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','ongoing','completed')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS exam_forms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exam_session_id INTEGER NOT NULL REFERENCES exam_sessions(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'submitted' CHECK(status IN ('submitted','approved','rejected')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(exam_session_id, student_id)
    );
  `);
  for (const sql of [
    "CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)",
    "CREATE INDEX IF NOT EXISTS idx_users_campus ON users(campus_id)",
    "CREATE INDEX IF NOT EXISTS idx_students_user ON students(user_id)",
    "CREATE INDEX IF NOT EXISTS idx_students_campus ON students(campus_id)",
    "CREATE INDEX IF NOT EXISTS idx_enrollments_student ON enrollments(student_id)",
    "CREATE INDEX IF NOT EXISTS idx_enrollments_offering ON enrollments(offering_id)",
    "CREATE INDEX IF NOT EXISTS idx_offerings_term ON course_offerings(term)",
    "CREATE INDEX IF NOT EXISTS idx_invoices_student ON fee_invoices(student_id)",
    "CREATE INDEX IF NOT EXISTS idx_payments_invoice ON payments(invoice_id)",
    "CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at)",
    "CREATE INDEX IF NOT EXISTS idx_service_requests_user ON service_requests(user_id)",
    "CREATE INDEX IF NOT EXISTS idx_admission_apps_campus ON admission_applications(campus_id)",
  ]) { try { db.exec(sql); } catch {} }

  // Additive campus/scope columns (safe migration)
  addColumnIfMissing(db,'users','campus_id','INTEGER REFERENCES campuses(id)');
  addColumnIfMissing(db,'users','phone','TEXT');
  addColumnIfMissing(db,'users','must_reset_password','INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing(db,'departments','campus_id','INTEGER REFERENCES campuses(id)');
  addColumnIfMissing(db,'programs','campus_id','INTEGER REFERENCES campuses(id)');
  addColumnIfMissing(db,'courses','campus_id','INTEGER REFERENCES campuses(id)');
  addColumnIfMissing(db,'course_offerings','campus_id','INTEGER REFERENCES campuses(id)');
  addColumnIfMissing(db,'students','campus_id','INTEGER REFERENCES campuses(id)');
  addColumnIfMissing(db,'students','department_id','INTEGER REFERENCES departments(id)');
  addColumnIfMissing(db,'students','address','TEXT');
  addColumnIfMissing(db,'faculty','campus_id','INTEGER REFERENCES campuses(id)');
  addColumnIfMissing(db,'notices','campus_id','INTEGER REFERENCES campuses(id)');
  addColumnIfMissing(db,'fee_invoices','campus_id','INTEGER REFERENCES campuses(id)');
  addColumnIfMissing(db,'hostels','campus_id','INTEGER REFERENCES campuses(id)');
  addColumnIfMissing(db,'grievances','campus_id','INTEGER REFERENCES campuses(id)');
  addColumnIfMissing(db,'assessments','submitted_by','INTEGER REFERENCES users(id)');
  addColumnIfMissing(db,'assessments','submitted_at','TEXT');
  addColumnIfMissing(db,'assessments','locked','INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing(db,'attendance','locked','INTEGER NOT NULL DEFAULT 0');

  // Seed campuses (real structure)
  const existingCampuses = db.prepare('SELECT COUNT(*) as c FROM campuses').get().c;
  if (existingCampuses === 0) {
    const ins = db.prepare('INSERT INTO campuses(code,name,city,state,type,website_url,active) VALUES(?,?,?,?,?,?,1)');
    const rows = [
      ['MESRA','BIT Mesra','Ranchi','Jharkhand','main','https://www.bitmesra.ac.in/'],
      ['PATNA','BIT Off Campus Patna','Patna','Bihar','off-campus','https://www.bitmesra.ac.in/bitpatna'],
      ['JAIPUR','BIT Off Campus Jaipur','Jaipur','Rajasthan','off-campus','https://www.bitmesra.ac.in/bitjaipur'],
      ['DEOGHAR','BIT Off Campus Deoghar','Deoghar','Jharkhand','off-campus','https://www.bitmesra.ac.in/bitdeoghar'],
      ['LALPUR','BIT Off Campus Lalpur','Ranchi','Jharkhand','off-campus','https://www.bitmesra.ac.in/bitlalpur'],
      ['NOIDA','BIT Off Campus Noida','Noida','Uttar Pradesh','off-campus','https://www.bitmesra.ac.in/bitnoida'],
      ['POLY','BIT University Polytechnic','Ranchi','Jharkhand','polytechnic','https://www.bitmesra.ac.in/univpoly'],
    ];
    for (const r of rows) ins.run(...r);
  }
  // backfill campus_id to MESRA for existing demo rows
  const mesra = db.prepare("SELECT id FROM campuses WHERE code='MESRA'").get();
  if (mesra) {
    const cid = mesra.id;
    for (const t of ['users','departments','programs','courses','course_offerings','students','faculty','notices','fee_invoices','hostels','grievances']) {
      if (hasColumn(db,t,'campus_id')) db.prepare(`UPDATE ${t} SET campus_id=? WHERE campus_id IS NULL`).run(cid);
    }
  }

  const termCount = db.prepare('SELECT COUNT(*) as c FROM academic_terms').get().c;
  if (termCount === 0) {
    const ins = db.prepare('INSERT INTO academic_terms(code,name,start_date,end_date,status) VALUES(?,?,?,?,?)');
    ins.run('MO-2026','Monsoon 2026','2026-07-01','2026-12-15','active');
    ins.run('SP-2027','Spring 2027','2027-01-01','2027-05-31','planned');
  }

  // Ensure core roles exist
  const roleIns = db.prepare('INSERT OR IGNORE INTO roles(name,description) VALUES(?,?)');
  [['SUPER_ADMIN','Institute-wide admin'],['CAMPUS_ADMIN','Campus admin'],['ADMISSION_ADMIN','Admissions'],['EXAM_ADMIN','Exams'],['ACCOUNTS_ADMIN','Accounts'],['HOD','Head of Department'],['DEPT_ADMIN','Department admin'],['FACULTY','Faculty'],['STUDENT','Student'],['APPLICANT','Applicant'],['RECRUITER','Recruiter'],['ALUMNI','Alumni'],['STAFF','Staff'],['ADMIN','Full access (legacy)']].forEach(r=>roleIns.run(...r));

  // Basic permissions
  const permIns = db.prepare('INSERT OR IGNORE INTO permissions(code,description) VALUES(?,?)');
  [['*','all'],['users.manage','manage users'],['masters.manage','manage masters'],['import.manage','manage imports'],['attendance.mark','mark attendance'],['attendance.read.self','read own attendance'],['fees.read.self','read own fees'],['results.read.self','read own results'],['admission.apply','apply admission']].forEach(p=>permIns.run(...p));
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  const test = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(test, 'hex'));
}

function seedIfEmpty(db) {
  const row = db.prepare('SELECT COUNT(*) as c FROM users').get();
  if (row.c > 0) return;
  const seedDemo = String(process.env.SEED_DEMO ?? (process.env.NODE_ENV === 'production' ? 'false' : 'true')).toLowerCase() !== 'false';
  if (!seedDemo) {
    console.log('[INFO] SEED_DEMO=false: skipping demo seed. Create users via import/admin APIs.');
    return;
  }

  const insertRole = db.prepare('INSERT OR IGNORE INTO roles(name, description) VALUES(?,?)');
  insertRole.run('ADMIN', 'Full access');
  insertRole.run('FACULTY', 'Faculty access to assigned courses');
  insertRole.run('STUDENT', 'Student access to own records');
  insertRole.run('RECRUITER', 'Placement recruiter');

  const roles = Object.fromEntries(db.prepare('SELECT name,id FROM roles').all().map(r => [r.name, r.id]));
  const insUser = db.prepare('INSERT INTO users(email,password_hash,full_name,role_id) VALUES(?,?,?,?)');
  const insDept = db.prepare('INSERT INTO departments(code,name,description) VALUES(?,?,?)');
  const insProg = db.prepare('INSERT INTO programs(department_id,code,name,degree,duration_years) VALUES(?,?,?,?,?)');
  const insStudent = db.prepare('INSERT INTO students(user_id,roll_no,program_id,batch_year,semester,phone,hostel_status) VALUES(?,?,?,?,?,?,?)');
  const insFaculty = db.prepare('INSERT INTO faculty(user_id,emp_code,department_id,designation) VALUES(?,?,?,?)');
  const insCourse = db.prepare('INSERT INTO courses(department_id,code,title,credits) VALUES(?,?,?,?)');
  const insOffer = db.prepare('INSERT INTO course_offerings(course_id,faculty_id,term,section,room,day_of_week,start_hour,end_hour,capacity) VALUES(?,?,?,?,?,?,?,?,?)');
  const insEnroll = db.prepare('INSERT INTO enrollments(student_id,offering_id,status) VALUES(?,?,?)');
  const insNotice = db.prepare('INSERT INTO notices(title,body,category,priority,posted_by) VALUES(?,?,?,?,?)');
  const insInvoice = db.prepare('INSERT INTO fee_invoices(student_id,term,amount_due,amount_paid,status,due_date) VALUES(?,?,?,?,?,?)');
  const insHostel = db.prepare('INSERT INTO hostels(name,type,capacity) VALUES(?,?,?)');
  const insBook = db.prepare('INSERT INTO books(isbn,title,author,copies_total,copies_available) VALUES(?,?,?,?,?)');
  const insCompany = db.prepare('INSERT INTO companies(name,sector) VALUES(?,?)');
  const insDrive = db.prepare('INSERT INTO placement_drives(company_id,title,role,ctc_lpa,eligible_program,drive_date,status) VALUES(?,?,?,?,?,?,?)');
  const insGrievance = db.prepare('INSERT INTO grievances(user_id,subject,description,category,status,priority) VALUES(?,?,?,?,?,?)');

  const adminId = insUser.run('admin@bitmesra.ac.in', hashPassword('Admin@123'), 'System Admin', roles.ADMIN).lastInsertRowid;
  const fac1User = insUser.run('skumar@bitmesra.ac.in', hashPassword('Faculty@123'), 'Dr. Sanjay Kumar', roles.FACULTY).lastInsertRowid;
  const fac2User = insUser.run('asingh@bitmesra.ac.in', hashPassword('Faculty@123'), 'Dr. Anita Singh', roles.FACULTY).lastInsertRowid;
  const stu1User = insUser.run('btech10001.24@bitmesra.ac.in', hashPassword('Student@123'), 'Rahul Sharma', roles.STUDENT).lastInsertRowid;
  const stu2User = insUser.run('btech10002.24@bitmesra.ac.in', hashPassword('Student@123'), 'Priya Verma', roles.STUDENT).lastInsertRowid;
  const stu3User = insUser.run('imba10001.24@bitmesra.ac.in', hashPassword('Student@123'), 'Aman Kumar', roles.STUDENT).lastInsertRowid;

  const cse = insDept.run('CSE', 'Computer Science & Engineering', 'Computing, AI, systems').lastInsertRowid;
  const ece = insDept.run('ECE', 'Electronics & Communication Engineering', 'Electronics and communication').lastInsertRowid;
  const mgmt = insDept.run('MGMT', 'Management Studies', 'Business and management').lastInsertRowid;

  const btechCse = insProg.run(cse, 'BTECH-CSE', 'B.Tech Computer Science & Engineering', 'B.Tech', 4).lastInsertRowid;
  const btechEce = insProg.run(ece, 'BTECH-ECE', 'B.Tech Electronics & Communication', 'B.Tech', 4).lastInsertRowid;
  const imba = insProg.run(mgmt, 'IMBA', 'Integrated MBA', 'IMBA', 5).lastInsertRowid;

  const fac1 = insFaculty.run(fac1User, 'EMP001', cse, 'Associate Professor').lastInsertRowid;
  const fac2 = insFaculty.run(fac2User, 'EMP002', ece, 'Assistant Professor').lastInsertRowid;

  const stu1 = insStudent.run(stu1User, 'BTECH/10001/24', btechCse, 2024, 3, '9000000001', 'hosteller').lastInsertRowid;
  const stu2 = insStudent.run(stu2User, 'BTECH/10002/24', btechCse, 2024, 3, '9000000002', 'day-scholar').lastInsertRowid;
  const stu3 = insStudent.run(stu3User, 'IMBA/10001/24', imba, 2024, 3, '9000000003', 'hosteller').lastInsertRowid;

  const cs201 = insCourse.run(cse, 'CS201', 'Data Structures', 4).lastInsertRowid;
  const cs203 = insCourse.run(cse, 'CS203', 'Database Management Systems', 4).lastInsertRowid;
  const ec201 = insCourse.run(ece, 'EC201', 'Digital Electronics', 3).lastInsertRowid;
  const ma201 = insCourse.run(cse, 'MA201', 'Discrete Mathematics', 3).lastInsertRowid;

  const off1 = insOffer.run(cs201, fac1, 'MO-2026', 'A', 'R-101', 1, 9, 10, 60).lastInsertRowid;
  const off2 = insOffer.run(cs203, fac1, 'MO-2026', 'A', 'R-102', 2, 10, 11, 60).lastInsertRowid;
  const off3 = insOffer.run(ec201, fac2, 'MO-2026', 'A', 'R-201', 3, 11, 12, 60).lastInsertRowid;
  const off4 = insOffer.run(ma201, fac1, 'MO-2026', 'A', 'R-103', 4, 9, 10, 60).lastInsertRowid;

  insEnroll.run(stu1, off1, 'enrolled'); insEnroll.run(stu1, off2, 'enrolled'); insEnroll.run(stu1, off4, 'enrolled');
  insEnroll.run(stu2, off1, 'enrolled'); insEnroll.run(stu2, off2, 'enrolled');
  insEnroll.run(stu3, off4, 'enrolled');

  // attendance sample
  const e1 = db.prepare("SELECT id FROM enrollments WHERE student_id=? AND offering_id=?").get(stu1, off1).id;
  const e2 = db.prepare("SELECT id FROM enrollments WHERE student_id=? AND offering_id=?").get(stu1, off2).id;
  const insAtt = db.prepare('INSERT INTO attendance(enrollment_id,att_date,status,marked_by) VALUES(?,?,?,?)');
  insAtt.run(e1, '2026-08-03', 'present', fac1User);
  insAtt.run(e1, '2026-08-10', 'present', fac1User);
  insAtt.run(e1, '2026-08-17', 'absent', fac1User);
  insAtt.run(e2, '2026-08-04', 'present', fac1User);
  insAtt.run(e2, '2026-08-11', 'late', fac1User);

  // assessments
  const insAs = db.prepare('INSERT INTO assessments(enrollment_id,component,marks_obtained,max_marks,grade) VALUES(?,?,?,?,?)');
  insAs.run(e1, 'mid', 24, 30, 'A');
  insAs.run(e1, 'quiz', 8, 10, 'A');
  insAs.run(e2, 'mid', 18, 30, 'B');

  insNotice.run('Monsoon 2026 Registration Open', 'Semester registration for MO-2026 is open on ERP. Students must complete registration before the deadline.', 'academic', 'high', adminId);
  insNotice.run('Mid-Semester Examination Schedule', 'Mid-semester exams will be conducted as per department schedule. Check ERP for details.', 'exam', 'high', adminId);
  insNotice.run('Hostel Allotment (MO 2026)', 'Hostel room allotment list for MO 2026 is published. Report to hostel office with ID.', 'general', 'normal', adminId);
  insNotice.run('Placement Drive: TCS', 'TCS campus drive registration open for eligible B.Tech students.', 'placement', 'normal', adminId);

  const inv1 = insInvoice.run(stu1, 'MO-2026', 145000, 50000, 'partial', '2026-08-31').lastInsertRowid;
  insInvoice.run(stu2, 'MO-2026', 145000, 0, 'due', '2026-08-31');
  insInvoice.run(stu3, 'MO-2026', 160000, 160000, 'paid', '2026-08-31');
  db.prepare('INSERT INTO payments(invoice_id,amount,method,txn_ref,received_by) VALUES(?,?,?,?,?)')
    .run(inv1, 50000, 'netbanking', 'TXN-DEMO-001', adminId);

  insHostel.run('Hostel-1 (Boys)', 'boys', 200);
  insHostel.run('Hostel-2 (Girls)', 'girls', 200);
  const h1 = db.prepare("SELECT id FROM hostels WHERE name LIKE 'Hostel-1%'").get().id;
  db.prepare('INSERT INTO hostel_allocations(student_id,hostel_id,room_no,status) VALUES(?,?,?,?)').run(stu1, h1, 'B-204', 'active');

  insBook.run('9780262033848', 'Introduction to Algorithms', 'Cormen et al.', 5, 4);
  insBook.run('9780073523323', 'Database System Concepts', 'Silberschatz et al.', 4, 4);
  insBook.run('9780132350884', 'Clean Code', 'Robert C. Martin', 3, 3);
  db.prepare('INSERT INTO library_loans(book_id,student_id,due_at,status) VALUES(?,?,?,?)')
    .run(1, stu1, '2026-09-15', 'issued');
  db.prepare('UPDATE books SET copies_available = copies_available - 1 WHERE id=1').run();

  const tcs = insCompany.run('TCS', 'IT Services').lastInsertRowid;
  const infy = insCompany.run('Infosys', 'IT Services').lastInsertRowid;
  const drive1 = insDrive.run(tcs, 'TCS Ninja 2026', 'Assistant System Engineer', 3.6, 'B.Tech', '2026-09-10', 'open').lastInsertRowid;
  insDrive.run(infy, 'Infosys SE Role', 'Systems Engineer', 3.6, 'B.Tech', '2026-09-20', 'open');
  db.prepare('INSERT INTO placement_applications(drive_id,student_id,status) VALUES(?,?,?)').run(drive1, stu1, 'applied');

  insGrievance.run(stu1User, 'ERP password reset issue', 'Unable to reset ERP password from old email.', 'erp', 'open', 2);
  insGrievance.run(stu2User, 'Library book renewal', 'Need renewal for DBMS book for 7 more days.', 'library', 'in_progress', 3);

  db.prepare('INSERT INTO audit_logs(user_id,action,entity,entity_id,details) VALUES(?,?,?,?,?)')
    .run(adminId, 'SEED', 'system', '1', 'Initial demo data seeded');

  // Backfill campus_id for seeded rows
  const mesra = db.prepare("SELECT id FROM campuses WHERE code='MESRA'").get();
  if (mesra) {
    const cid = mesra.id;
    for (const t of ['users','departments','programs','courses','course_offerings','students','faculty','notices','fee_invoices','hostels','grievances']) {
      try { db.prepare(`UPDATE ${t} SET campus_id=? WHERE campus_id IS NULL`).run(cid); } catch(e) {}
    }
  }
}

module.exports = { getDb, initDb, hashPassword, verifyPassword };

