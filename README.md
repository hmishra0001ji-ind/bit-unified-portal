# BIT Unified Portal (Local MVP + B1-B5)

Unified BIT Mesra website + ERP portal prototype (multi-campus foundation).

## Run
`ash
cd bit-unified-portal
node src/server.js
`
Open: http://localhost:3000

## Dev demo logins (only when SEED_DEMO!=false)
- Admin: admin@bitmesra.ac.in / Admin@123
- Faculty: skumar@bitmesra.ac.in / Faculty@123
- Student: btech10001.24@bitmesra.ac.in / Student@123

## What's built
- Public site + role portals (Student/Faculty/Admin)
- Multi-campus masters (campuses/departments/programs/courses/offerings/batches)
- Scoped RBAC foundation (role scopes + campus checks)
- Auth: DB sessions, CSRF, rate limit, SEED_DEMO gate
- Academics: registration (term/window), add-drop workflow, attendance/assessment lock, result publish
- Fees: invoices/payments (idempotent txn_ref), structures, refunds
- Services: service requests, grievances, hostel/library basics
- B4: admissions apply/review/convert, exam sessions/forms, placement companies/drives
- Ops: /api/health, /api/ready, /api/admin/audit

## Verify
`ash
node docs/smoke-test.mjs
`

## Key docs
- docs/STAGE_A_MASTER_PLAN.md (Stage A redesign + deep blueprint + status)
- docs/PRODUCTION_PREP.md
- docs/BIT_LINKS_INVENTORY.md

## Production note
Local runtime uses Node + SQLite. Real production needs Postgres/Redis/SSO/payment/email/SMS/CI/CD/WAF/TLS and real BIT data (blocked without credentials/data).
