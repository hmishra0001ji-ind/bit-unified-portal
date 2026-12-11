# Runbook: Auth/IDOR incident
1. Disable affected endpoint/feature flag.
2. Review audit_logs for suspicious actor/requestId/IP.
3. Rotate sessions (revoke sessions table rows).
4. Patch policy check and add regression test.
5. Notify stakeholders and document impact.
