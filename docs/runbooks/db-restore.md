# Runbook: DB restore
1. Declare incident; freeze writes.
2. Identify restore point (RPO).
3. Restore managed Postgres PITR/snapshot to new instance.
4. Run smoke tests against restored DB.
5. Switch app DATABASE_URL.
6. Verify and reopen traffic.
