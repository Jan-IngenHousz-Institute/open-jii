CREATE TABLE "seed_plots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"collection_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"trial_id" uuid NOT NULL,
	"identifier" text NOT NULL,
	"replicate" text NOT NULL,
	CONSTRAINT "seed_plot_scope" UNIQUE("organization_id","collection_id","id"),
	CONSTRAINT "seed_plot_label" UNIQUE("organization_id","collection_id","trial_id","identifier"),
	CONSTRAINT "seed_plot_label_nonblank" CHECK (length(trim("seed_plots"."identifier")) > 0)
);
--> statement-breakpoint
CREATE TABLE "seed_sowing_cancellations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"collection_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"sowing_id" uuid NOT NULL,
	"command_id" uuid NOT NULL,
	"returned_amount" numeric(20, 3) NOT NULL,
	"reason" text NOT NULL,
	CONSTRAINT "seed_sowing_cancellation_scope" UNIQUE("organization_id","collection_id","id"),
	CONSTRAINT "seed_sowing_cancel_once" UNIQUE("organization_id","collection_id","sowing_id"),
	CONSTRAINT "seed_sowing_return_nonnegative" CHECK ("seed_sowing_cancellations"."returned_amount" >= 0 and length(trim("seed_sowing_cancellations"."reason")) > 0)
);
--> statement-breakpoint
CREATE TABLE "seed_sowing_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"collection_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"plot_id" uuid NOT NULL,
	"packet_id" uuid NOT NULL,
	"version" uuid DEFAULT gen_random_uuid() NOT NULL,
	"amount" numeric(20, 3) NOT NULL,
	"stock_unit" text NOT NULL,
	"sown_on" date NOT NULL,
	CONSTRAINT "seed_sowing_draft_scope" UNIQUE("organization_id","collection_id","id"),
	CONSTRAINT "seed_sowing_draft_plot" UNIQUE("organization_id","collection_id","plot_id"),
	CONSTRAINT "seed_draft_amount" CHECK ("seed_sowing_drafts"."amount" > 0 and "seed_sowing_drafts"."stock_unit" in ('grams','seeds') and ("seed_sowing_drafts"."stock_unit" <> 'seeds' or "seed_sowing_drafts"."amount" = trunc("seed_sowing_drafts"."amount")))
);
--> statement-breakpoint
CREATE TABLE "seed_sowings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"collection_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"plot_id" uuid NOT NULL,
	"packet_id" uuid NOT NULL,
	"command_id" uuid NOT NULL,
	"amount" numeric(20, 3) NOT NULL,
	"stock_unit" text NOT NULL,
	"sown_on" date NOT NULL,
	CONSTRAINT "seed_sowing_scope" UNIQUE("organization_id","collection_id","id"),
	CONSTRAINT "seed_sowing_amount" CHECK ("seed_sowings"."amount" > 0 and "seed_sowings"."stock_unit" in ('grams','seeds') and ("seed_sowings"."stock_unit" <> 'seeds' or "seed_sowings"."amount" = trunc("seed_sowings"."amount")))
);
--> statement-breakpoint
CREATE TABLE "seed_trials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"collection_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"season" text NOT NULL,
	"site" text NOT NULL,
	"experiment_reference" text,
	CONSTRAINT "seed_trial_scope" UNIQUE("organization_id","collection_id","id"),
	CONSTRAINT "seed_trial_code" UNIQUE("organization_id","collection_id","code")
);
--> statement-breakpoint
ALTER TABLE "seed_counters" DROP CONSTRAINT "seed_counter_kind";--> statement-breakpoint
ALTER TABLE "seed_plots" ADD CONSTRAINT "seed_plots_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_plots" ADD CONSTRAINT "seed_plots_organization_id_collection_id_seed_collections_organization_id_id_fk" FOREIGN KEY ("organization_id","collection_id") REFERENCES "public"."seed_collections"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_plots" ADD CONSTRAINT "seed_plots_organization_id_collection_id_trial_id_seed_trials_organization_id_collection_id_id_fk" FOREIGN KEY ("organization_id","collection_id","trial_id") REFERENCES "public"."seed_trials"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_sowing_cancellations" ADD CONSTRAINT "seed_sowing_cancellations_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_sowing_cancellations" ADD CONSTRAINT "seed_sowing_cancellations_organization_id_collection_id_seed_collections_organization_id_id_fk" FOREIGN KEY ("organization_id","collection_id") REFERENCES "public"."seed_collections"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_sowing_cancellations" ADD CONSTRAINT "seed_sowing_cancellations_organization_id_collection_id_sowing_id_seed_sowings_organization_id_collection_id_id_fk" FOREIGN KEY ("organization_id","collection_id","sowing_id") REFERENCES "public"."seed_sowings"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_sowing_cancellations" ADD CONSTRAINT "seed_sowing_cancellations_organization_id_collection_id_command_id_seed_commands_organization_id_collection_id_id_fk" FOREIGN KEY ("organization_id","collection_id","command_id") REFERENCES "public"."seed_commands"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_sowing_drafts" ADD CONSTRAINT "seed_sowing_drafts_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_sowing_drafts" ADD CONSTRAINT "seed_sowing_drafts_organization_id_collection_id_seed_collections_organization_id_id_fk" FOREIGN KEY ("organization_id","collection_id") REFERENCES "public"."seed_collections"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_sowing_drafts" ADD CONSTRAINT "seed_sowing_drafts_organization_id_collection_id_plot_id_seed_plots_organization_id_collection_id_id_fk" FOREIGN KEY ("organization_id","collection_id","plot_id") REFERENCES "public"."seed_plots"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_sowing_drafts" ADD CONSTRAINT "seed_sowing_drafts_organization_id_collection_id_packet_id_seed_packets_organization_id_collection_id_id_fk" FOREIGN KEY ("organization_id","collection_id","packet_id") REFERENCES "public"."seed_packets"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_sowings" ADD CONSTRAINT "seed_sowings_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_sowings" ADD CONSTRAINT "seed_sowings_organization_id_collection_id_seed_collections_organization_id_id_fk" FOREIGN KEY ("organization_id","collection_id") REFERENCES "public"."seed_collections"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_sowings" ADD CONSTRAINT "seed_sowings_organization_id_collection_id_plot_id_seed_plots_organization_id_collection_id_id_fk" FOREIGN KEY ("organization_id","collection_id","plot_id") REFERENCES "public"."seed_plots"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_sowings" ADD CONSTRAINT "seed_sowings_organization_id_collection_id_packet_id_seed_packets_organization_id_collection_id_id_fk" FOREIGN KEY ("organization_id","collection_id","packet_id") REFERENCES "public"."seed_packets"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_sowings" ADD CONSTRAINT "seed_sowings_organization_id_collection_id_command_id_seed_commands_organization_id_collection_id_id_fk" FOREIGN KEY ("organization_id","collection_id","command_id") REFERENCES "public"."seed_commands"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_trials" ADD CONSTRAINT "seed_trials_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_trials" ADD CONSTRAINT "seed_trials_organization_id_collection_id_seed_collections_organization_id_id_fk" FOREIGN KEY ("organization_id","collection_id") REFERENCES "public"."seed_collections"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "seed_sowing_plot" ON "seed_sowings" USING btree ("organization_id","collection_id","plot_id");--> statement-breakpoint
ALTER TABLE "seed_counters" ADD CONSTRAINT "seed_counter_kind" CHECK ("seed_counters"."kind" in ('genotype','lot','packet','trial'));--> statement-breakpoint
-- History facts override the broad runtime defaults from migration 0006.
REVOKE UPDATE, DELETE ON public.seed_sowings, public.seed_sowing_cancellations FROM PUBLIC, equipment_runtime;
--> statement-breakpoint
CREATE TRIGGER seed_sowings_history BEFORE UPDATE OR DELETE ON public.seed_sowings
FOR EACH ROW EXECUTE FUNCTION public.forbid_seed_history_mutation();
--> statement-breakpoint
CREATE TRIGGER seed_sowing_cancellations_history BEFORE UPDATE OR DELETE ON public.seed_sowing_cancellations
FOR EACH ROW EXECUTE FUNCTION public.forbid_seed_history_mutation();
--> statement-breakpoint
CREATE TRIGGER seed_trials_identity BEFORE UPDATE OR DELETE ON public.seed_trials
FOR EACH ROW EXECUTE FUNCTION public.forbid_seed_identity_mutation();
--> statement-breakpoint
CREATE TRIGGER seed_plots_identity BEFORE UPDATE OR DELETE ON public.seed_plots
FOR EACH ROW EXECUTE FUNCTION public.forbid_seed_identity_mutation();
--> statement-breakpoint
-- Draft packet, amount and unit may change; its saved plot and author may not.
CREATE TRIGGER seed_sowing_drafts_identity BEFORE UPDATE OF id, organization_id, collection_id, actor_id, created_at ON public.seed_sowing_drafts
FOR EACH ROW EXECUTE FUNCTION public.forbid_seed_identity_mutation();
--> statement-breakpoint
CREATE FUNCTION public.forbid_seed_plot_relabel() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF (to_jsonb(NEW) -> 'trial_id') IS DISTINCT FROM (to_jsonb(OLD) -> 'trial_id')
    OR (to_jsonb(NEW) -> 'identifier') IS DISTINCT FROM (to_jsonb(OLD) -> 'identifier')
    OR (to_jsonb(NEW) -> 'replicate') IS DISTINCT FROM (to_jsonb(OLD) -> 'replicate')
    OR (to_jsonb(NEW) -> 'plot_id') IS DISTINCT FROM (to_jsonb(OLD) -> 'plot_id')
  THEN RAISE EXCEPTION 'Seed plot identity is permanent'; END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER seed_plots_labels BEFORE UPDATE ON public.seed_plots
FOR EACH ROW EXECUTE FUNCTION public.forbid_seed_plot_relabel();
--> statement-breakpoint
CREATE TRIGGER seed_sowing_drafts_plot BEFORE UPDATE ON public.seed_sowing_drafts
FOR EACH ROW EXECUTE FUNCTION public.forbid_seed_plot_relabel();

--> statement-breakpoint
-- Reviewed personal text only; permanent plot labels and experiment joins remain protected.
INSERT INTO privacy_owner.seed_text_columns (table_name, column_name, mode) VALUES
 ('seed_trials', 'name', 'text'), ('seed_trials', 'season', 'text'),
 ('seed_trials', 'site', 'text'), ('seed_sowing_cancellations', 'reason', 'text');
