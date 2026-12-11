-- 001_init_core.rollback.sql
BEGIN;
DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS campuses;
DROP TABLE IF EXISTS roles;
COMMIT;
