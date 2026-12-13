CREATE TABLE "seed_metadata_exports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"collection_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT clock_timestamp() NOT NULL,
	"trial_id" uuid NOT NULL,
	"command_id" uuid NOT NULL,
	"field_keys" text[] NOT NULL,
	CONSTRAINT "seed_metadata_export_scope" UNIQUE("organization_id","collection_id","id"),
	CONSTRAINT "seed_metadata_export_command" UNIQUE("organization_id","collection_id","command_id"),
	CONSTRAINT "seed_metadata_export_fields" CHECK (cardinality("seed_metadata_exports"."field_keys") between 3 and 13 and array_position("seed_metadata_exports"."field_keys", NULL) is null and "seed_metadata_exports"."field_keys" @> ARRAY['plot_id','lot_code','sowing_state']::text[] and "seed_metadata_exports"."field_keys" <@ ARRAY['plot_id','lot_code','sowing_state','genotype_code','genotype','origin_trial','origin_year','origin_site','origin_plot','origin_replicate','sowing_date','trial_code','replicate']::text[])
);
--> statement-breakpoint
ALTER TABLE "seed_metadata_exports" ADD CONSTRAINT "seed_metadata_exports_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_metadata_exports" ADD CONSTRAINT "seed_metadata_exports_organization_id_collection_id_seed_collections_organization_id_id_fk" FOREIGN KEY ("organization_id","collection_id") REFERENCES "public"."seed_collections"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_metadata_exports" ADD CONSTRAINT "seed_metadata_exports_organization_id_collection_id_trial_id_seed_trials_organization_id_collection_id_id_fk" FOREIGN KEY ("organization_id","collection_id","trial_id") REFERENCES "public"."seed_trials"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_metadata_exports" ADD CONSTRAINT "seed_metadata_exports_organization_id_collection_id_command_id_seed_commands_organization_id_collection_id_id_fk" FOREIGN KEY ("organization_id","collection_id","command_id") REFERENCES "public"."seed_commands"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "seed_metadata_export_history" ON "seed_metadata_exports" USING btree ("organization_id","collection_id","trial_id","created_at","id");
--> statement-breakpoint
-- Preparation receipts retain only controlled field keys and scoped actor links.
REVOKE UPDATE, DELETE ON public.seed_metadata_exports FROM PUBLIC, equipment_runtime;
--> statement-breakpoint
CREATE TRIGGER seed_metadata_exports_history BEFORE UPDATE OR DELETE ON public.seed_metadata_exports
FOR EACH ROW EXECUTE FUNCTION public.forbid_seed_history_mutation();
