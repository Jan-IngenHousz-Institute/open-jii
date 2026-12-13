\set ON_ERROR_STOP on
-- Run with psql -X against the platform database. The default preview rolls back.
BEGIN;
DO $$
BEGIN
  IF current_database() NOT IN ('openjii_dev_db', 'openjii_prod_db')
    OR NOT EXISTS (SELECT FROM pg_database WHERE datname = current_database()
                   AND datdba = current_user::regrole)
  THEN RAISE EXCEPTION 'Connect as the platform database owner';
  END IF;
END $$;

CREATE TEMP TABLE before_connect ON COMMIT DROP AS
SELECT oid, rolname, has_database_privilege(oid, current_database(), 'CONNECT') AS allowed
FROM pg_roles WHERE rolcanlogin;
SELECT format('REVOKE CONNECT ON DATABASE %I FROM PUBLIC', current_database()) \gexec
SELECT rolname, allowed AS currently_allowed,
       has_database_privilege(oid, current_database(), 'CONNECT') AS after_revoke,
       allowed AND NOT has_database_privilege(oid, current_database(), 'CONNECT') AS loses_connect
FROM before_connect ORDER BY rolname;

\if :{?approved_database}
\if :{?accept_losses}
\else
\set accept_losses '[]'
\endif
SELECT current_database() = :'approved_database' AND
  coalesce(jsonb_agg(rolname ORDER BY rolname), '[]'::jsonb) = :'accept_losses'::jsonb AS approved
FROM before_connect
WHERE allowed AND NOT has_database_privilege(oid, current_database(), 'CONNECT') \gset
\if :approved
COMMIT;
\else
ROLLBACK;
DO $$ BEGIN RAISE EXCEPTION 'Database or accepted CONNECT losses do not match preview'; END $$;
\endif
\else
ROLLBACK;
\endif
