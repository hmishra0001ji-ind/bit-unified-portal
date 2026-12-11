# BIT Unified Portal (ERP + Multi-Campus Website)

Unified digital platform for BIT Mesra and extension campuses — public website + role-based ERP portal in one system.

## Live/Local
- Local: `http://localhost:3000`
- ERP Portal: `http://localhost:3000/portal`
- Health: `http://localhost:3000/api/health`

## Campuses
- Mesra, Patna, Deoghar, Jaipur, Lalpur, Noida, University Polytechnic
- Campus portals: `/campuses/{mesra|patna|deoghar|jaipur|lalpur|noida|polytechnic}/`

## Key Features
- Role-based access (Student/Faculty/Admin) with session auth + CSRF
- Admissions, academics, attendance, exams/results, fees/payments/receipts
- Hostel, library, requests/grievances, HR, inventory, research, alumni, reports
- Document upload (local storage), audit logs, notices
- Multi-campus ERP directory and campus-wise UI

## Security (implemented)
- DB-backed sessions (`HttpOnly`, `SameSite`, `Secure` in production)
- CSRF protection on mutating APIs
- Deny-by-default API auth gate + role checks
- Campus/ownership checks on key resources
- Password hashing (bcrypt), strong password policy, login lockout/rate limiting
- Security headers + CSP, request timeout, audit logging

## Tech Stack
- Node.js (ESM), built-in `node:http`, `node:sqlite`
- Static frontend (HTML/CSS/JS)
- Adapters ready: PostgreSQL, Redis, Payment/Email/SMS/SSO

## Quick Start (Windows)
```bat
run.bat
```
Or:
```powershell
npm install
node src/server.js
```

## Production Start (PM2)
```powershell
copy .env.example .env
# set SESSION_SECRET and production values
pm2 start src/server.js --name bit-portal --time
```

## Environment
See `.env.example`. Required in production:
- `SESSION_SECRET`

Optional integrations:
- `DB_DRIVER`, `DATABASE_URL` (PostgreSQL)
- `REDIS_URL`
- SMTP / SMS / SSO / Payment provider keys

## Tests
```powershell
node --test tests/*.test.mjs
node docs/smoke-test.mjs
```

## Deployment Notes
- Production-ready configs included: `Dockerfile`, `docker-compose.yml`, `infra/nginx.conf`, PM2 config.
- For real production: use HTTPS + domain, managed PostgreSQL/Redis, real provider credentials, monitoring/WAF, backups/DR drills.

## Project Structure
See repository folders: `src/`, `public/`, `docs/`, `sql/`, `scripts/`, `tests/`, `infra/`.
