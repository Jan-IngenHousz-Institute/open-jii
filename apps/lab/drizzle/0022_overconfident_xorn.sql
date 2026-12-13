CREATE TABLE "seed_observation_type_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"collection_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"type_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"name" text NOT NULL,
	"value_kind" text NOT NULL,
	"unit" text,
	"min" numeric(30, 10),
	"max" numeric(30, 10),
	CONSTRAINT "seed_observation_version_scope" UNIQUE("organization_id","collection_id","id"),
	CONSTRAINT "seed_observation_version_type_scope" UNIQUE("organization_id","collection_id","type_id","id"),
	CONSTRAINT "seed_observation_version_number" UNIQUE("organization_id","collection_id","type_id","version"),
	CONSTRAINT "seed_observation_version_positive" CHECK ("seed_observation_type_versions"."version">0),
	CONSTRAINT "seed_observation_definition_name" CHECK (length(trim("seed_observation_type_versions"."name")) between 1 and 100),
	CONSTRAINT "seed_observation_value_kind" CHECK ("seed_observation_type_versions"."value_kind" in ('text','number','boolean','date','germination')),
	CONSTRAINT "seed_observation_definition_range" CHECK (("seed_observation_type_versions"."min" is null or "seed_observation_type_versions"."max" is null or "seed_observation_type_versions"."min"<="seed_observation_type_versions"."max") and ("seed_observation_type_versions"."value_kind" in ('number','germination') or ("seed_observation_type_versions"."min" is null and "seed_observation_type_versions"."max" is null and "seed_observation_type_versions"."unit" is null))),
	CONSTRAINT "seed_observation_germination_definition" CHECK ("seed_observation_type_versions"."value_kind"<>'germination' or ("seed_observation_type_versions"."unit"='%' and "seed_observation_type_versions"."min"=0 and "seed_observation_type_versions"."max"=100 and "seed_observation_type_versions"."unit" is not null and "seed_observation_type_versions"."min" is not null and "seed_observation_type_versions"."max" is not null))
);
--> statement-breakpoint
CREATE TABLE "seed_observation_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"collection_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"current_version_id" uuid,
	"builtin_key" text,
	CONSTRAINT "seed_observation_type_scope" UNIQUE("organization_id","collection_id","id"),
	CONSTRAINT "seed_observation_builtin" UNIQUE("organization_id","collection_id","builtin_key"),
	CONSTRAINT "seed_observation_builtin_key" CHECK ("seed_observation_types"."builtin_key" is null or "seed_observation_types"."builtin_key" = 'germination')
);
--> statement-breakpoint
CREATE TABLE "seed_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"collection_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"lot_id" uuid NOT NULL,
	"type_id" uuid NOT NULL,
	"definition_version_id" uuid NOT NULL,
	"sequence" bigint GENERATED ALWAYS AS IDENTITY (sequence name "seed_observations_sequence_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"observed_date" date NOT NULL,
	"method" text NOT NULL,
	"value" jsonb NOT NULL,
	"numeric_value" numeric(30, 10),
	"corrects_id" uuid,
	"reason" text,
	CONSTRAINT "seed_observation_scope" UNIQUE("organization_id","collection_id","id"),
	CONSTRAINT "seed_observation_target_type_scope" UNIQUE("organization_id","collection_id","lot_id","type_id","id"),
	CONSTRAINT "seed_observation_one_correction" UNIQUE("organization_id","collection_id","corrects_id"),
	CONSTRAINT "seed_observation_method" CHECK (length(trim("seed_observations"."method")) between 1 and 1000),
	CONSTRAINT "seed_observation_correction_reason" CHECK (("seed_observations"."corrects_id" is null and "seed_observations"."reason" is null) or ("seed_observations"."corrects_id" is not null and "seed_observations"."corrects_id"<>"seed_observations"."id" and "seed_observations"."reason" is not null and length(trim("seed_observations"."reason")) between 1 and 1000))
);
--> statement-breakpoint
ALTER TABLE "seed_observation_type_versions" ADD CONSTRAINT "seed_observation_type_versions_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_observation_type_versions" ADD CONSTRAINT "seed_observation_type_versions_organization_id_collection_id_seed_collections_organization_id_id_fk" FOREIGN KEY ("organization_id","collection_id") REFERENCES "public"."seed_collections"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_observation_type_versions" ADD CONSTRAINT "seed_observation_version_type_fk" FOREIGN KEY ("organization_id","collection_id","type_id") REFERENCES "public"."seed_observation_types"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_observation_types" ADD CONSTRAINT "seed_observation_types_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_observation_types" ADD CONSTRAINT "seed_observation_types_organization_id_collection_id_seed_collections_organization_id_id_fk" FOREIGN KEY ("organization_id","collection_id") REFERENCES "public"."seed_collections"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_observation_types" ADD CONSTRAINT "seed_observation_current_version_fk" FOREIGN KEY ("organization_id","collection_id","id","current_version_id") REFERENCES "public"."seed_observation_type_versions"("organization_id","collection_id","type_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_observations" ADD CONSTRAINT "seed_observations_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_observations" ADD CONSTRAINT "seed_observations_organization_id_collection_id_seed_collections_organization_id_id_fk" FOREIGN KEY ("organization_id","collection_id") REFERENCES "public"."seed_collections"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_observations" ADD CONSTRAINT "seed_observation_lot_fk" FOREIGN KEY ("organization_id","collection_id","lot_id") REFERENCES "public"."seed_lots"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_observations" ADD CONSTRAINT "seed_observation_definition_fk" FOREIGN KEY ("organization_id","collection_id","type_id","definition_version_id") REFERENCES "public"."seed_observation_type_versions"("organization_id","collection_id","type_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_observations" ADD CONSTRAINT "seed_observation_correction_fk" FOREIGN KEY ("organization_id","collection_id","lot_id","type_id","corrects_id") REFERENCES "public"."seed_observations"("organization_id","collection_id","lot_id","type_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "seed_observation_latest" ON "seed_observations" USING btree ("organization_id","collection_id","lot_id","type_id","observed_date","sequence");
--> statement-breakpoint
REVOKE UPDATE, DELETE ON public.seed_observation_type_versions, public.seed_observations FROM equipment_runtime, PUBLIC;
--> statement-breakpoint
CREATE TRIGGER seed_observation_versions_append_only BEFORE UPDATE OR DELETE ON public.seed_observation_type_versions FOR EACH ROW EXECUTE FUNCTION public.forbid_seed_history_mutation();
--> statement-breakpoint
CREATE TRIGGER seed_observations_append_only BEFORE UPDATE OR DELETE ON public.seed_observations FOR EACH ROW EXECUTE FUNCTION public.forbid_seed_history_mutation();
--> statement-breakpoint
CREATE TRIGGER seed_observation_types_identity BEFORE UPDATE OR DELETE ON public.seed_observation_types FOR EACH ROW EXECUTE FUNCTION public.forbid_seed_identity_mutation();
--> statement-breakpoint
CREATE FUNCTION public.validate_seed_observation() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE definition public.seed_observation_type_versions; original public.seed_observations; expected numeric; tested numeric; germinated numeric; raw text;
BEGIN
 SELECT * INTO STRICT definition FROM public.seed_observation_type_versions WHERE organization_id=NEW.organization_id AND collection_id=NEW.collection_id AND type_id=NEW.type_id AND id=NEW.definition_version_id;
 IF NEW.corrects_id IS NOT NULL THEN
  SELECT * INTO STRICT original FROM public.seed_observations WHERE organization_id=NEW.organization_id AND collection_id=NEW.collection_id AND lot_id=NEW.lot_id AND type_id=NEW.type_id AND id=NEW.corrects_id;
  IF original.definition_version_id <> NEW.definition_version_id THEN RAISE EXCEPTION 'Correction must retain definition version'; END IF;
 END IF;
 raw := NEW.value #>> '{}';
 CASE definition.value_kind
 WHEN 'number' THEN
  IF jsonb_typeof(NEW.value)<>'string' OR raw !~ '^-?(0|[1-9][0-9]{0,19})(\.[0-9]{1,10})?$' THEN RAISE EXCEPTION 'Invalid observation number'; END IF;
  expected := raw::numeric;
 WHEN 'germination' THEN
  IF jsonb_typeof(NEW.value)<>'object' OR NOT (NEW.value ?& ARRAY['tested','germinated']) OR (NEW.value - 'tested' - 'germinated') <> '{}'::jsonb OR jsonb_typeof(NEW.value->'tested')<>'number' OR jsonb_typeof(NEW.value->'germinated')<>'number' THEN RAISE EXCEPTION 'Invalid germination counts'; END IF;
  tested := (NEW.value->>'tested')::numeric; germinated := (NEW.value->>'germinated')::numeric;
  IF tested<1 OR tested>1000000000 OR tested<>trunc(tested) OR germinated<0 OR germinated>tested OR germinated<>trunc(germinated) THEN RAISE EXCEPTION 'Invalid germination counts'; END IF;
  expected := round(100*germinated/tested,10);
 WHEN 'boolean' THEN
  IF jsonb_typeof(NEW.value)<>'boolean' THEN RAISE EXCEPTION 'Invalid observation boolean'; END IF;
 WHEN 'date' THEN
  IF jsonb_typeof(NEW.value)<>'string' OR raw !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR raw < '0001-01-01' OR to_char(raw::date,'YYYY-MM-DD')<>raw THEN RAISE EXCEPTION 'Invalid observation date'; END IF;
 WHEN 'text' THEN
  IF jsonb_typeof(NEW.value)<>'string' OR length(trim(raw)) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Invalid observation text'; END IF;
 ELSE RAISE EXCEPTION 'Unknown observation kind';
 END CASE;
 IF NEW.numeric_value IS DISTINCT FROM expected OR (expected IS NOT NULL AND ((definition.min IS NOT NULL AND expected<definition.min) OR (definition.max IS NOT NULL AND expected>definition.max))) THEN RAISE EXCEPTION 'Invalid numeric observation projection'; END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER seed_observation_validate BEFORE INSERT ON public.seed_observations FOR EACH ROW EXECUTE FUNCTION public.validate_seed_observation();

--> statement-breakpoint
CREATE FUNCTION public.preserve_seed_observation_builtin() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
 IF NEW.builtin_key IS DISTINCT FROM OLD.builtin_key THEN
  RAISE EXCEPTION 'Observation builtin key is permanent';
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER seed_observation_builtin_immutable BEFORE UPDATE OF builtin_key ON public.seed_observation_types
FOR EACH ROW EXECUTE FUNCTION public.preserve_seed_observation_builtin();

--> statement-breakpoint
INSERT INTO privacy_owner.seed_text_columns (table_name,column_name,mode) VALUES
 ('seed_observation_type_versions','name','text'),
 ('seed_observations','method','text'),
 ('seed_observations','reason','text');
