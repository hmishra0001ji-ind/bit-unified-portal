# Production Prep (B5)

## Current runtime (local/demo)
- Node.js + built-in SQLite (
ode:sqlite)
- Start: 
ode src/server.js

## Production target
- App: Node.js stateless container
- DB: PostgreSQL (migrate from SQLite schema)
- Cache/session/rate-limit: Redis
- Storage: S3-compatible for documents
- TLS/WAF/CDN: Nginx/Cloudflare/AWS ALB

## Env
- NODE_ENV=production
- SESSION_SECRET (required)
- SEED_DEMO=false
- DATABASE_URL (Postgres, when migrated)
- REDIS_URL (when migrated)

## Pre-deploy checklist
- [ ] Set strong SESSION_SECRET
- [ ] SEED_DEMO=false
- [ ] Run migrations on Postgres
- [ ] Import real campus/department/program/user masters
- [ ] Enable HTTPS + secure cookies
- [ ] Configure SSO/SMTP/SMS/payment gateway secrets in vault
- [ ] Backups/PITR + monitoring/alerts
- [ ] RBAC/IDOR/load/security tests

## Notes
- Dockerfile/docker-compose included as prep skeleton.
- SQLite remains local default until Postgres migration is implemented.
