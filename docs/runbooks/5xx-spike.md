# Runbook: 5xx spike
1. Check `/api/health` and `/api/ready`.
2. Check app logs for requestId/error.
3. Check DB connectivity/CPU/disk.
4. If bad deploy: rollback to previous image tag.
5. If DB issue: failover to standby (managed Postgres).
6. Postmortem within 24h.
