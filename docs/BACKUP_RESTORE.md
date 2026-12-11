# Backup/Restore (template)
# Backup (managed Postgres): enable PITR + daily snapshots.
# Manual export:
# pg_dump "$DATABASE_URL" -Fc -f backup.dump
# Restore:
# pg_restore --clean --if-exists -d "$DATABASE_URL" backup.dump
# Validate:
# node docs/smoke-test.mjs
