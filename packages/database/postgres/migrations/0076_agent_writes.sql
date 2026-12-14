CREATE TABLE "agent_run_keys" (
	"ran_by" uuid NOT NULL,
	"workbook_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	CONSTRAINT "agent_run_keys_ran_by_workbook_id_run_id_pk" PRIMARY KEY("ran_by","workbook_id","run_id")
);
--> statement-breakpoint
ALTER TABLE "agent_run_keys" ADD CONSTRAINT "agent_run_keys_ran_by_users_id_fk" FOREIGN KEY ("ran_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_run_keys" ADD CONSTRAINT "agent_run_keys_workbook_id_workbooks_id_fk" FOREIGN KEY ("workbook_id") REFERENCES "public"."workbooks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE TABLE "agent_create_requests" (
	"user_id" uuid NOT NULL,
	"client_id" text NOT NULL,
	"operation" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"write_id" uuid NOT NULL,
	"request_hash" text NOT NULL,
	"result" jsonb,
	CONSTRAINT "agent_create_request_key" PRIMARY KEY("user_id","client_id","operation","idempotency_key"),
	CONSTRAINT "agent_create_requests_write" UNIQUE("write_id")
);
--> statement-breakpoint
CREATE TABLE "agent_run_results" (
	"ran_by" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"workbook_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"request_hash" text NOT NULL,
	"report" jsonb NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT statement_timestamp() NOT NULL,
	"expires_at" timestamp with time zone DEFAULT statement_timestamp() + interval '168 hours' NOT NULL,
	CONSTRAINT "agent_run_results_ran_by_workbook_id_run_id_pk" PRIMARY KEY("ran_by","workbook_id","run_id")
);
--> statement-breakpoint
CREATE TABLE "agent_writes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"client_id" text NOT NULL,
	"client_name" text NOT NULL,
	"operation" text NOT NULL,
	"target_kind" text NOT NULL,
	"outcome" text DEFAULT 'pending' NOT NULL,
	"target_id" uuid,
	"before_revision" text,
	"after_revision" text,
	"request_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT statement_timestamp() NOT NULL,
	CONSTRAINT "agent_writes_outcome" CHECK ("agent_writes"."outcome" IN ('pending', 'failed', 'succeeded'))
);
--> statement-breakpoint
ALTER TABLE "macros" ADD COLUMN "revision" bigint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "oauth_consents" ADD COLUMN "write_grant_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "oauth_consents" ADD COLUMN "write_declined" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "protocols" ADD COLUMN "revision" bigint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "workbooks" ADD COLUMN "revision" bigint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_create_requests" ADD CONSTRAINT "agent_create_requests_write_id_agent_writes_id_fk" FOREIGN KEY ("write_id") REFERENCES "public"."agent_writes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_run_results" ADD CONSTRAINT "agent_run_results_ran_by_users_id_fk" FOREIGN KEY ("ran_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_run_results" ADD CONSTRAINT "agent_run_results_workbook_id_workbooks_id_fk" FOREIGN KEY ("workbook_id") REFERENCES "public"."workbooks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_writes" ADD CONSTRAINT "agent_writes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_run_latest" ON "agent_run_results" USING btree ("ran_by","workbook_id","recorded_at");--> statement-breakpoint
CREATE INDEX "agent_run_expiry" ON "agent_run_results" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "agent_writes_by_client" ON "agent_writes" USING btree ("user_id","client_id","created_at","id");--> statement-breakpoint
CREATE INDEX "agent_writes_retention" ON "agent_writes" USING btree ("created_at");
--> statement-breakpoint
CREATE FUNCTION advance_resource_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.revision := CASE WHEN TG_OP = 'INSERT' THEN 1 ELSE OLD.revision + 1 END;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER macros_revision BEFORE INSERT OR UPDATE ON macros
  FOR EACH ROW EXECUTE FUNCTION advance_resource_revision();
--> statement-breakpoint
CREATE TRIGGER protocols_revision BEFORE INSERT OR UPDATE ON protocols
  FOR EACH ROW EXECUTE FUNCTION advance_resource_revision();
--> statement-breakpoint
CREATE TRIGGER workbooks_revision BEFORE INSERT OR UPDATE ON workbooks
  FOR EACH ROW EXECUTE FUNCTION advance_resource_revision();
