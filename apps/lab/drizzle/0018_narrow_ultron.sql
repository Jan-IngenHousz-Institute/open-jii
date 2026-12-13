CREATE TABLE "seed_collections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"default_low_grams" numeric(20, 3),
	"default_low_seeds" numeric(20, 3),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "seed_collections_organization_id_unique" UNIQUE("organization_id"),
	CONSTRAINT "seed_collections_scope" UNIQUE("organization_id","id"),
	CONSTRAINT "seed_collection_thresholds" CHECK (("seed_collections"."default_low_grams" is null or "seed_collections"."default_low_grams" >= 0) and ("seed_collections"."default_low_seeds" is null or ("seed_collections"."default_low_seeds" >= 0 and "seed_collections"."default_low_seeds" = trunc("seed_collections"."default_low_seeds"))))
);
--> statement-breakpoint
CREATE TABLE "seed_commands" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"collection_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"actor_id" text NOT NULL,
	"request_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"payload_hash" text NOT NULL,
	"result" jsonb NOT NULL,
	CONSTRAINT "seed_command_scope" UNIQUE("organization_id","collection_id","id"),
	CONSTRAINT "seed_command_request" UNIQUE("organization_id","collection_id","request_id")
);
--> statement-breakpoint
CREATE TABLE "seed_counters" (
	"organization_id" text NOT NULL,
	"collection_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"next_value" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "seed_counters_organization_id_collection_id_kind_pk" PRIMARY KEY("organization_id","collection_id","kind"),
	CONSTRAINT "seed_counter_positive" CHECK ("seed_counters"."next_value" > 0),
	CONSTRAINT "seed_counter_kind" CHECK ("seed_counters"."kind" in ('genotype','lot','packet'))
);
--> statement-breakpoint
CREATE TABLE "seed_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"collection_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"actor_id" text NOT NULL,
	"sequence" bigint GENERATED ALWAYS AS IDENTITY (sequence name "seed_events_sequence_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"kind" text NOT NULL,
	"lot_id" uuid,
	"packet_id" uuid,
	"corrects_id" uuid,
	"reason" text,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "seed_event_scope" UNIQUE("organization_id","collection_id","id"),
	CONSTRAINT "seed_event_correction_reason" CHECK ("seed_events"."corrects_id" is null or ("seed_events"."corrects_id" <> "seed_events"."id" and length(trim("seed_events"."reason")) > 0 and "seed_events"."reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "seed_genotypes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"collection_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"actor_id" text NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"aliases" text[] DEFAULT '{}'::text[] NOT NULL,
	"source_reference" text,
	CONSTRAINT "seed_genotype_scope" UNIQUE("organization_id","collection_id","id"),
	CONSTRAINT "seed_genotype_code" UNIQUE("organization_id","collection_id","code")
);
--> statement-breakpoint
CREATE TABLE "seed_lots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"collection_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"actor_id" text NOT NULL,
	"code" text NOT NULL,
	"genotype_id" uuid,
	"origin_trial" text,
	"origin_year" integer,
	"origin_site" text,
	"origin_plot" text,
	"origin_replicate" text,
	"agreement_summary" text,
	"agreement_url" text,
	"status" text DEFAULT 'active' NOT NULL,
	"low_stock_threshold" numeric(20, 3),
	CONSTRAINT "seed_lot_scope" UNIQUE("organization_id","collection_id","id"),
	CONSTRAINT "seed_lot_code" UNIQUE("organization_id","collection_id","code"),
	CONSTRAINT "seed_lot_status" CHECK ("seed_lots"."status" in ('active','discarded','quarantined')),
	CONSTRAINT "seed_lot_threshold" CHECK ("seed_lots"."low_stock_threshold" is null or "seed_lots"."low_stock_threshold" >= 0)
);
--> statement-breakpoint
CREATE TABLE "seed_packets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"collection_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"actor_id" text NOT NULL,
	"code" text NOT NULL,
	"label_code" text NOT NULL,
	"lot_id" uuid NOT NULL,
	"place_id" uuid,
	"stock_unit" text NOT NULL,
	"balance" numeric(20, 3),
	CONSTRAINT "seed_packets_label_code_unique" UNIQUE("label_code"),
	CONSTRAINT "seed_packet_scope" UNIQUE("organization_id","collection_id","id"),
	CONSTRAINT "seed_packet_lot_scope" UNIQUE("organization_id","collection_id","lot_id","id"),
	CONSTRAINT "seed_packet_code" UNIQUE("organization_id","collection_id","code"),
	CONSTRAINT "seed_packet_unit" CHECK ("seed_packets"."stock_unit" in ('grams','seeds')),
	CONSTRAINT "seed_packet_balance" CHECK ("seed_packets"."balance" is null or ("seed_packets"."balance" >= 0 and ("seed_packets"."stock_unit" <> 'seeds' or "seed_packets"."balance" = trunc("seed_packets"."balance")))),
	CONSTRAINT "seed_label_format" CHECK ("seed_packets"."label_code" ~ '^S[0-9A-HJKMNP-TV-Z]{8}$')
);
--> statement-breakpoint
CREATE TABLE "seed_places" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"collection_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"actor_id" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"parent_id" uuid,
	CONSTRAINT "seed_place_scope" UNIQUE("organization_id","collection_id","id"),
	CONSTRAINT "seed_place_kind" CHECK ("seed_places"."kind" in ('room','cabinet','box')),
	CONSTRAINT "seed_place_not_self" CHECK ("seed_places"."parent_id" is null or "seed_places"."parent_id" <> "seed_places"."id")
);
--> statement-breakpoint
ALTER TABLE "seed_commands" ADD CONSTRAINT "seed_commands_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_commands" ADD CONSTRAINT "seed_commands_organization_id_collection_id_seed_collections_organization_id_id_fk" FOREIGN KEY ("organization_id","collection_id") REFERENCES "public"."seed_collections"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_counters" ADD CONSTRAINT "seed_counters_organization_id_collection_id_seed_collections_organization_id_id_fk" FOREIGN KEY ("organization_id","collection_id") REFERENCES "public"."seed_collections"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_events" ADD CONSTRAINT "seed_events_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_events" ADD CONSTRAINT "seed_events_organization_id_collection_id_seed_collections_organization_id_id_fk" FOREIGN KEY ("organization_id","collection_id") REFERENCES "public"."seed_collections"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_events" ADD CONSTRAINT "seed_events_organization_id_collection_id_lot_id_packet_id_seed_packets_organization_id_collection_id_lot_id_id_fk" FOREIGN KEY ("organization_id","collection_id","lot_id","packet_id") REFERENCES "public"."seed_packets"("organization_id","collection_id","lot_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_events" ADD CONSTRAINT "seed_events_organization_id_collection_id_lot_id_seed_lots_organization_id_collection_id_id_fk" FOREIGN KEY ("organization_id","collection_id","lot_id") REFERENCES "public"."seed_lots"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_events" ADD CONSTRAINT "seed_events_organization_id_collection_id_packet_id_seed_packets_organization_id_collection_id_id_fk" FOREIGN KEY ("organization_id","collection_id","packet_id") REFERENCES "public"."seed_packets"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_events" ADD CONSTRAINT "seed_events_organization_id_collection_id_corrects_id_seed_events_organization_id_collection_id_id_fk" FOREIGN KEY ("organization_id","collection_id","corrects_id") REFERENCES "public"."seed_events"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_genotypes" ADD CONSTRAINT "seed_genotypes_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_genotypes" ADD CONSTRAINT "seed_genotypes_organization_id_collection_id_seed_collections_organization_id_id_fk" FOREIGN KEY ("organization_id","collection_id") REFERENCES "public"."seed_collections"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_lots" ADD CONSTRAINT "seed_lots_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_lots" ADD CONSTRAINT "seed_lots_organization_id_collection_id_seed_collections_organization_id_id_fk" FOREIGN KEY ("organization_id","collection_id") REFERENCES "public"."seed_collections"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_lots" ADD CONSTRAINT "seed_lots_organization_id_collection_id_genotype_id_seed_genotypes_organization_id_collection_id_id_fk" FOREIGN KEY ("organization_id","collection_id","genotype_id") REFERENCES "public"."seed_genotypes"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_packets" ADD CONSTRAINT "seed_packets_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_packets" ADD CONSTRAINT "seed_packets_organization_id_collection_id_seed_collections_organization_id_id_fk" FOREIGN KEY ("organization_id","collection_id") REFERENCES "public"."seed_collections"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_packets" ADD CONSTRAINT "seed_packets_organization_id_collection_id_lot_id_seed_lots_organization_id_collection_id_id_fk" FOREIGN KEY ("organization_id","collection_id","lot_id") REFERENCES "public"."seed_lots"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_packets" ADD CONSTRAINT "seed_packets_organization_id_collection_id_place_id_seed_places_organization_id_collection_id_id_fk" FOREIGN KEY ("organization_id","collection_id","place_id") REFERENCES "public"."seed_places"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_places" ADD CONSTRAINT "seed_places_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_places" ADD CONSTRAINT "seed_places_organization_id_collection_id_seed_collections_organization_id_id_fk" FOREIGN KEY ("organization_id","collection_id") REFERENCES "public"."seed_collections"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_places" ADD CONSTRAINT "seed_places_organization_id_collection_id_parent_id_seed_places_organization_id_collection_id_id_fk" FOREIGN KEY ("organization_id","collection_id","parent_id") REFERENCES "public"."seed_places"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "seed_event_lot_time" ON "seed_events" USING btree ("organization_id","collection_id","lot_id","created_at");--> statement-breakpoint
CREATE INDEX "seed_lot_genotype" ON "seed_lots" USING btree ("organization_id","collection_id","genotype_id");--> statement-breakpoint
CREATE INDEX "seed_packet_lot" ON "seed_packets" USING btree ("organization_id","collection_id","lot_id");
--> statement-breakpoint
-- One collection per upstream organization; this is reference data, never access.
INSERT INTO public.seed_collections (id, organization_id, name)
VALUES ('64b99423-aeee-48ae-b548-9cad87147fd1', '1beb5413-3b39-4d16-81b9-87ea686dfb45', 'JII seed collection');
--> statement-breakpoint
-- No runtime switch can bypass this. An offline owner writes an exact one-use
-- authorization for an approved privacy case; only actor_id may change.
CREATE TABLE privacy_owner.seed_history_redactions (
  table_name text NOT NULL,
  row_id uuid NOT NULL,
  organization_id text NOT NULL,
  collection_id uuid NOT NULL,
  case_id uuid NOT NULL REFERENCES public.privacy_requests(id),
  actor_id text NOT NULL REFERENCES public."user"(id),
  PRIMARY KEY (table_name, row_id),
  FOREIGN KEY (organization_id, collection_id) REFERENCES public.seed_collections(organization_id, id)
);
--> statement-breakpoint
REVOKE ALL ON privacy_owner.seed_history_redactions FROM PUBLIC, equipment_runtime;
--> statement-breakpoint
CREATE FUNCTION public.forbid_seed_history_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND current_user = pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = TG_RELID))
    AND (to_jsonb(NEW) - 'actor_id') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'actor_id')
  THEN
    DELETE FROM privacy_owner.seed_history_redactions r
    USING public.privacy_requests p
    WHERE r.table_name = TG_TABLE_NAME AND r.row_id = OLD.id
      AND r.organization_id = OLD.organization_id AND r.collection_id = OLD.collection_id
      AND p.id = r.case_id AND p.kind = 'erasure' AND p.status = 'approved'
      AND p.user_id = OLD.actor_id AND r.actor_id = NEW.actor_id;
    IF FOUND THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'Seed history is append-only';
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.forbid_seed_identity_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Seed identity is permanent';
  END IF;
  IF current_user = pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = TG_RELID))
    AND (to_jsonb(NEW) - 'actor_id') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'actor_id')
    AND (to_jsonb(OLD) ? 'actor_id')
    AND (to_jsonb(NEW) -> 'actor_id') IS DISTINCT FROM (to_jsonb(OLD) -> 'actor_id')
  THEN
    DELETE FROM privacy_owner.seed_history_redactions r
    USING public.privacy_requests p
    WHERE r.table_name = TG_TABLE_NAME AND r.row_id = OLD.id
      AND r.organization_id = OLD.organization_id AND r.collection_id = OLD.collection_id
      AND p.id = r.case_id AND p.kind = 'erasure' AND p.status = 'approved'
      AND p.user_id = OLD.actor_id AND r.actor_id = NEW.actor_id;
    IF FOUND THEN RETURN NEW; END IF;
  END IF;
  IF (to_jsonb(NEW) -> 'organization_id') IS DISTINCT FROM (to_jsonb(OLD) -> 'organization_id')
    OR (to_jsonb(NEW) -> 'collection_id') IS DISTINCT FROM (to_jsonb(OLD) -> 'collection_id')
    OR (to_jsonb(NEW) -> 'id') IS DISTINCT FROM (to_jsonb(OLD) -> 'id')
    OR (to_jsonb(NEW) -> 'actor_id') IS DISTINCT FROM (to_jsonb(OLD) -> 'actor_id')
    OR (to_jsonb(NEW) -> 'created_at') IS DISTINCT FROM (to_jsonb(OLD) -> 'created_at')
    OR (to_jsonb(NEW) -> 'code') IS DISTINCT FROM (to_jsonb(OLD) -> 'code')
    OR (to_jsonb(NEW) -> 'label_code') IS DISTINCT FROM (to_jsonb(OLD) -> 'label_code')
    OR (to_jsonb(NEW) -> 'stock_unit') IS DISTINCT FROM (to_jsonb(OLD) -> 'stock_unit')
    OR (to_jsonb(NEW) -> 'lot_id') IS DISTINCT FROM (to_jsonb(OLD) -> 'lot_id')
  THEN
    RAISE EXCEPTION 'Seed identity is permanent';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER seed_collections_identity BEFORE UPDATE OR DELETE ON public.seed_collections
FOR EACH ROW EXECUTE FUNCTION public.forbid_seed_identity_mutation();
--> statement-breakpoint
CREATE TRIGGER seed_genotypes_identity BEFORE UPDATE OR DELETE ON public.seed_genotypes
FOR EACH ROW EXECUTE FUNCTION public.forbid_seed_identity_mutation();
--> statement-breakpoint
CREATE TRIGGER seed_lots_identity BEFORE UPDATE OR DELETE ON public.seed_lots
FOR EACH ROW EXECUTE FUNCTION public.forbid_seed_identity_mutation();
--> statement-breakpoint
CREATE TRIGGER seed_packets_identity BEFORE UPDATE OR DELETE ON public.seed_packets
FOR EACH ROW EXECUTE FUNCTION public.forbid_seed_identity_mutation();
--> statement-breakpoint
CREATE TRIGGER seed_places_identity BEFORE UPDATE ON public.seed_places
FOR EACH ROW EXECUTE FUNCTION public.forbid_seed_identity_mutation();
--> statement-breakpoint
CREATE TRIGGER seed_counters_identity BEFORE UPDATE ON public.seed_counters
FOR EACH ROW EXECUTE FUNCTION public.forbid_seed_identity_mutation();
--> statement-breakpoint
CREATE TRIGGER seed_events_append_only BEFORE UPDATE OR DELETE ON public.seed_events
FOR EACH ROW EXECUTE FUNCTION public.forbid_seed_history_mutation();
--> statement-breakpoint
CREATE TRIGGER seed_commands_append_only BEFORE UPDATE OR DELETE ON public.seed_commands
FOR EACH ROW EXECUTE FUNCTION public.forbid_seed_history_mutation();
--> statement-breakpoint
REVOKE UPDATE, DELETE ON public.seed_events, public.seed_commands FROM equipment_runtime, PUBLIC;

--> statement-breakpoint
CREATE FUNCTION public.forbid_seed_counter_rewind() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Seed counters cannot be removed'; END IF;
  IF NEW.kind IS DISTINCT FROM OLD.kind OR NEW.next_value < OLD.next_value THEN
    RAISE EXCEPTION 'Seed counters cannot be rewound';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER seed_counters_monotonic BEFORE UPDATE OR DELETE ON public.seed_counters
FOR EACH ROW EXECUTE FUNCTION public.forbid_seed_counter_rewind();
