# BIT Unified Portal - System Design (FULL / MVP)

## 1. Problem
BIT Mesra's digital presence is spread across multiple websites/portals (main site, old site, ERP, placement portal, admissions, campus pages). This project delivers a **unified web + ERP portal** MVP that consolidates key services into one role-based system.

## 2. Scope (MVP)
**In scope:** public website, auth+RBAC, student/faculty/admin dashboards, enrollments/attendance/results, fees, grievances, notices, placement drives, AI assist, SQL schema + PL/SQL concepts, docs.  
**Out of scope:** real SBI/PG gateway, real SSO/Google/MS Teams, production infra, private ERP data scraping.

## 3. Architecture
- **Client:** responsive static HTML/CSS/JS (public site + ERP SPA page).
- **Server:** Node.js (`node:http`) REST API + static file serving.
- **DB:** SQLite via `node:sqlite` (`data.sqlite`), schema in `sql/schema.sql`.
- **Auth:** email/password, scrypt hash, signed HttpOnly cookie session.
- **RBAC:** roles `ADMIN`, `FACULTY`, `STUDENT`. Server-side middleware enforces role and ownership.

```
[Browser] -> [Node.js API/Static Server] -> [SQLite DB]
                 |-> Audit Log
                 |-> AI rule engine (local)
```

## 4. RBAC / Data Isolation
- Student: only own profile/enrollments/attendance/results/fees/grievances (`WHERE student.user_id = session.uid`).
- Faculty: only assigned offerings; attendance/assessment writes verify offering ownership (IDOR protection).
- Admin: full access; grievance triage, notices, users, payments, audit view.
- Every sensitive mutation writes an `audit_logs` row.

## 5. Data model (combined ER)
Entities merged from observed BIT ecosystem modules: users/roles, departments/programs/courses/offerings, students/faculty, enrollments/attendance/assessments, fee_invoices/payments, hostels/allocations, books/loans, notices, grievances/actions, companies/drives/applications, audit_logs.

See `docs/ER_DIAGRAM.md`.

## 6. DSA / Algorithms used
- **Trie (prefix index):** `PrefixIndex` in server for course/department/program smart search (`/api/public/search`).
- **Interval overlap:** `hasTimeConflict()` detects timetable clashes (day + [start,end) overlap). 
- **Priority queue ordering:** grievance queue ordered by status, priority, created_at (triage). 
- **DB indexing:** indexes on email/roll/enrollment/attendance/notice/grievance for fast lookups.

## 7. SQL / PL-SQL
- SQLite schema: normalized tables, FKs, CHECKs, UNIQUEs, indexes.
- Triggers: payment updates invoice status; grievance updated_at; audit on grievance insert.
- `sql/plsql_concepts.sql`: Oracle-style procedure/function/cursor/trigger examples (record_payment, attendance_pct, list_fee_defaulters, audit trigger).

## 8. AI Automation
- **BIT Assist chatbot:** local rule/keyword scorer, no external API/keys; answers admissions/ERP/fees/exam/attendance/hostel/placement/library/contact queries.
- **Notice auto-classification:** admin notice endpoint auto-detects category/priority when omitted.
- Designed for provider plug-in later (LLM can replace rule engine behind same interface).

## 9. Security / Quality (MVP)
- Parameterized SQL everywhere (no string-concatenated queries).
- Password hashing with `scrypt` + per-user salt.
- Signed HttpOnly SameSite cookie session.
- Input validation (required fields, mark ranges, enum checks).
- Safe error responses; no secrets in code.
- Ownership checks prevent IDOR (faculty/student).

## 10. Testing plan (executed)
- API happy path: login per role, student data, faculty attendance/assessment, admin notice/grievance action.
- Failure/edge: bad login, unauthorized access, forbidden role, invalid marks, duplicate apply.
- IDOR check: faculty cannot mark attendance for non-owned offering (server blocks).
- Static/UI smoke: pages load, portal renders. 

## 11. Future (next)
- Real payment gateway integration (approved provider), email/SMS notifications.
- Postgres migration + full PL/SQL/procs in DB, migrations tool.
- Document upload, timetable builder with conflict UI, richer analytics.
- LLM-backed assistant with RAG over BIT documents (with secrets managed).