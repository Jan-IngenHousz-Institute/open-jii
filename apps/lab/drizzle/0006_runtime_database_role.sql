-- Roles are cluster-wide; grants below belong only to this application database.
DO $$
BEGIN
  CREATE ROLE equipment_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
    NOINHERIT NOREPLICATION NOBYPASSRLS;
EXCEPTION WHEN duplicate_object OR unique_violation THEN
  -- Disposable test databases share a cluster. Never change an existing password.
  NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_roles WHERE rolname = 'equipment_runtime'
    AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
  ) OR EXISTS (
    SELECT 1 FROM pg_auth_members WHERE member = 'equipment_runtime'::regrole
  ) THEN
    RAISE EXCEPTION 'equipment_runtime must have no elevated attributes or memberships';
  END IF;
  EXECUTE format('REVOKE CREATE, TEMPORARY ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO equipment_runtime', current_database());
END $$;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO equipment_runtime;
--> statement-breakpoint
-- Public is the application schema. Drizzle's private schema is not granted.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public
TO equipment_runtime;
--> statement-breakpoint
-- Migrations run as the owner. Its future public tables get ordinary DML,
-- never ownership, TRUNCATE or grant options. New audit-only tables must revoke
-- UPDATE/DELETE in their creation migration, as events does below.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO equipment_runtime;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public
GRANT USAGE ON SEQUENCES TO equipment_runtime;
--> statement-breakpoint
REVOKE ALL ON TABLE public.events FROM equipment_runtime, PUBLIC;
--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE public.events TO equipment_runtime;
