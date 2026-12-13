CREATE TABLE "seed_imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"collection_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"command_id" uuid NOT NULL,
	"digest" text NOT NULL,
	"format_version" text NOT NULL,
	"row_count" integer NOT NULL,
	"row_ids" jsonb NOT NULL,
	CONSTRAINT "seed_import_scope" UNIQUE("organization_id","collection_id","id"),
	CONSTRAINT "seed_import_digest" UNIQUE("organization_id","collection_id","digest"),
	CONSTRAINT "seed_import_command" UNIQUE("organization_id","collection_id","command_id"),
	CONSTRAINT "seed_import_digest_shape" CHECK ("seed_imports"."digest" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "seed_import_format" CHECK ("seed_imports"."format_version" = 'seed-csv-v1'),
	CONSTRAINT "seed_import_rows" CHECK ("seed_imports"."row_count" between 1 and 1000 and jsonb_array_length("seed_imports"."row_ids") = "seed_imports"."row_count")
);
--> statement-breakpoint
ALTER TABLE "seed_imports" ADD CONSTRAINT "seed_imports_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_imports" ADD CONSTRAINT "seed_imports_organization_id_collection_id_seed_collections_organization_id_id_fk" FOREIGN KEY ("organization_id","collection_id") REFERENCES "public"."seed_collections"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_imports" ADD CONSTRAINT "seed_imports_organization_id_collection_id_command_id_seed_commands_organization_id_collection_id_id_fk" FOREIGN KEY ("organization_id","collection_id","command_id") REFERENCES "public"."seed_commands"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON seed_imports FROM equipment_runtime, PUBLIC;
--> statement-breakpoint
GRANT SELECT, INSERT ON seed_imports TO equipment_runtime;
--> statement-breakpoint
CREATE TRIGGER seed_imports_immutable BEFORE UPDATE OR DELETE ON seed_imports
FOR EACH ROW EXECUTE FUNCTION forbid_seed_history_mutation();
