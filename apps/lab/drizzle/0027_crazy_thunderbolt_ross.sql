ALTER TABLE "seed_observations" ALTER COLUMN "lot_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "seed_observations" ADD COLUMN "sowing_id" uuid;--> statement-breakpoint
ALTER TABLE "seed_observations" ADD CONSTRAINT "seed_observation_sowing_fk" FOREIGN KEY ("organization_id","collection_id","sowing_id") REFERENCES "public"."seed_sowings"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_observations" ADD CONSTRAINT "seed_observation_sowing_type_scope" UNIQUE("organization_id","collection_id","sowing_id","type_id","id");--> statement-breakpoint
ALTER TABLE "seed_observations" ADD CONSTRAINT "seed_observation_sowing_correction_fk" FOREIGN KEY ("organization_id","collection_id","sowing_id","type_id","corrects_id") REFERENCES "public"."seed_observations"("organization_id","collection_id","sowing_id","type_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "seed_observation_sowing_latest" ON "seed_observations" USING btree ("organization_id","collection_id","sowing_id","observed_date","sequence");--> statement-breakpoint
ALTER TABLE "seed_observations" ADD CONSTRAINT "seed_observation_exactly_one_target" CHECK (("seed_observations"."lot_id" is not null) <> ("seed_observations"."sowing_id" is not null));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.validate_seed_observation() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE definition public.seed_observation_type_versions; original public.seed_observations; expected numeric; tested numeric; germinated numeric; raw text;
BEGIN
 SELECT * INTO STRICT definition FROM public.seed_observation_type_versions WHERE organization_id=NEW.organization_id AND collection_id=NEW.collection_id AND type_id=NEW.type_id AND id=NEW.definition_version_id;
 IF NEW.corrects_id IS NOT NULL THEN
  SELECT * INTO STRICT original FROM public.seed_observations WHERE organization_id=NEW.organization_id AND collection_id=NEW.collection_id AND lot_id IS NOT DISTINCT FROM NEW.lot_id AND sowing_id IS NOT DISTINCT FROM NEW.sowing_id AND type_id=NEW.type_id AND id=NEW.corrects_id;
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
