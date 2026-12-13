CREATE TABLE "seed_harvests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"collection_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"command_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"source_sowing_id" uuid,
	"lot_id" uuid NOT NULL,
	"packet_id" uuid NOT NULL,
	"movement_id" uuid,
	"occurred_on" date NOT NULL,
	"amount" numeric(20, 3),
	"stock_unit" text NOT NULL,
	CONSTRAINT "seed_harvest_scope" UNIQUE("organization_id","collection_id","id"),
	CONSTRAINT "seed_harvest_lot_scope" UNIQUE("organization_id","collection_id","lot_id","id"),
	CONSTRAINT "seed_harvest_lot" UNIQUE("organization_id","collection_id","lot_id"),
	CONSTRAINT "seed_harvest_packet" UNIQUE("organization_id","collection_id","packet_id"),
	CONSTRAINT "seed_harvest_kind" CHECK (("seed_harvests"."kind"='harvest' and "seed_harvests"."source_sowing_id" is not null) or ("seed_harvests"."kind"='cross' and "seed_harvests"."source_sowing_id" is null)),
	CONSTRAINT "seed_harvest_amount" CHECK ("seed_harvests"."stock_unit" in ('grams','seeds') and ("seed_harvests"."amount" is null or ("seed_harvests"."amount">=0 and ("seed_harvests"."stock_unit"<>'seeds' or "seed_harvests"."amount"=trunc("seed_harvests"."amount")))) and (("seed_harvests"."amount" is null)=("seed_harvests"."movement_id" is null)))
);
--> statement-breakpoint
CREATE TABLE "seed_lot_parents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"collection_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"harvest_id" uuid NOT NULL,
	"child_lot_id" uuid NOT NULL,
	"parent_lot_id" uuid,
	"role" text NOT NULL,
	CONSTRAINT "seed_lot_parent_scope" UNIQUE("organization_id","collection_id","id"),
	CONSTRAINT "seed_lot_parent_role" UNIQUE("organization_id","collection_id","child_lot_id","role"),
	CONSTRAINT "seed_lot_parent_role_kind" CHECK ("seed_lot_parents"."role" in ('sown','maternal','paternal')),
	CONSTRAINT "seed_lot_parent_not_self" CHECK ("seed_lot_parents"."parent_lot_id" is null or "seed_lot_parents"."parent_lot_id"<>"seed_lot_parents"."child_lot_id")
);
--> statement-breakpoint
ALTER TABLE "seed_harvests" ADD CONSTRAINT "seed_harvests_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_harvests" ADD CONSTRAINT "seed_harvests_organization_id_collection_id_seed_collections_organization_id_id_fk" FOREIGN KEY ("organization_id","collection_id") REFERENCES "public"."seed_collections"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_harvests" ADD CONSTRAINT "seed_harvests_organization_id_collection_id_command_id_seed_commands_organization_id_collection_id_id_fk" FOREIGN KEY ("organization_id","collection_id","command_id") REFERENCES "public"."seed_commands"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_harvests" ADD CONSTRAINT "seed_harvests_organization_id_collection_id_source_sowing_id_seed_sowings_organization_id_collection_id_id_fk" FOREIGN KEY ("organization_id","collection_id","source_sowing_id") REFERENCES "public"."seed_sowings"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_harvests" ADD CONSTRAINT "seed_harvests_organization_id_collection_id_lot_id_seed_lots_organization_id_collection_id_id_fk" FOREIGN KEY ("organization_id","collection_id","lot_id") REFERENCES "public"."seed_lots"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_harvests" ADD CONSTRAINT "seed_harvests_organization_id_collection_id_packet_id_movement_id_seed_stock_movements_organization_id_collection_id_packet_id_id_fk" FOREIGN KEY ("organization_id","collection_id","packet_id","movement_id") REFERENCES "public"."seed_stock_movements"("organization_id","collection_id","packet_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_harvests" ADD CONSTRAINT "seed_harvests_organization_id_collection_id_lot_id_packet_id_seed_packets_organization_id_collection_id_lot_id_id_fk" FOREIGN KEY ("organization_id","collection_id","lot_id","packet_id") REFERENCES "public"."seed_packets"("organization_id","collection_id","lot_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_lot_parents" ADD CONSTRAINT "seed_lot_parents_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_lot_parents" ADD CONSTRAINT "seed_lot_parents_organization_id_collection_id_seed_collections_organization_id_id_fk" FOREIGN KEY ("organization_id","collection_id") REFERENCES "public"."seed_collections"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_lot_parents" ADD CONSTRAINT "seed_lot_parents_organization_id_collection_id_child_lot_id_harvest_id_seed_harvests_organization_id_collection_id_lot_id_id_fk" FOREIGN KEY ("organization_id","collection_id","child_lot_id","harvest_id") REFERENCES "public"."seed_harvests"("organization_id","collection_id","lot_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_lot_parents" ADD CONSTRAINT "seed_lot_parents_organization_id_collection_id_child_lot_id_seed_lots_organization_id_collection_id_id_fk" FOREIGN KEY ("organization_id","collection_id","child_lot_id") REFERENCES "public"."seed_lots"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_lot_parents" ADD CONSTRAINT "seed_lot_parents_organization_id_collection_id_parent_lot_id_seed_lots_organization_id_collection_id_id_fk" FOREIGN KEY ("organization_id","collection_id","parent_lot_id") REFERENCES "public"."seed_lots"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "seed_harvest_source" ON "seed_harvests" USING btree ("organization_id","collection_id","source_sowing_id");--> statement-breakpoint
CREATE INDEX "seed_lot_parent_reverse" ON "seed_lot_parents" USING btree ("organization_id","collection_id","parent_lot_id");
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON public.seed_harvests, public.seed_lot_parents FROM PUBLIC, equipment_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.seed_harvests, public.seed_lot_parents TO equipment_runtime;
--> statement-breakpoint
CREATE TRIGGER seed_harvests_history BEFORE UPDATE OR DELETE ON public.seed_harvests
FOR EACH ROW EXECUTE FUNCTION public.forbid_seed_history_mutation();
--> statement-breakpoint
CREATE TRIGGER seed_lot_parents_history BEFORE UPDATE OR DELETE ON public.seed_lot_parents
FOR EACH ROW EXECUTE FUNCTION public.forbid_seed_history_mutation();
