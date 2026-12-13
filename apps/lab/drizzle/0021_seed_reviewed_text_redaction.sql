-- Reviewed text patches are deliberately separate from actor replacement.
-- Invoker security only. No runtime access, session flag or trigger bypass.
CREATE TABLE privacy_owner.seed_text_columns (
  table_name text NOT NULL,
  column_name text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('text', 'text-array')),
  PRIMARY KEY (table_name, column_name)
);
--> statement-breakpoint
INSERT INTO privacy_owner.seed_text_columns (table_name,column_name,mode) VALUES
 ('seed_collections','name','text'),
 ('seed_genotypes','name','text'), ('seed_genotypes','aliases','text-array'),
 ('seed_lots','origin_site','text'), ('seed_lots','agreement_summary','text'),
 ('seed_places','name','text'), ('seed_events','reason','text'),
 ('seed_stock_movements','reason','text');
--> statement-breakpoint
CREATE TABLE privacy_owner.seed_text_redactions (
 table_name text NOT NULL,
 row_id uuid NOT NULL,
 organization_id text NOT NULL,
 collection_id uuid NOT NULL,
 case_id uuid NOT NULL REFERENCES public.privacy_requests(id),
 before_row jsonb NOT NULL,
 after_row jsonb NOT NULL,
 PRIMARY KEY (table_name,row_id),
 FOREIGN KEY (organization_id,collection_id) REFERENCES public.seed_collections(organization_id,id)
);
--> statement-breakpoint
REVOKE ALL ON privacy_owner.seed_text_columns, privacy_owner.seed_text_redactions FROM PUBLIC,equipment_runtime;
--> statement-breakpoint
CREATE FUNCTION privacy_owner.consume_seed_text_redaction(target_table text, before_image jsonb, after_image jsonb)
RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  permitted text[];
  field record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM privacy_owner.seed_text_redactions r
    WHERE r.table_name=target_table AND r.row_id=(before_image->>'id')::uuid)
  THEN RETURN false; END IF;
  SELECT array_agg(column_name) INTO permitted FROM privacy_owner.seed_text_columns WHERE table_name=target_table;
  IF permitted IS NULL OR before_image=after_image
    OR (before_image-permitted) IS DISTINCT FROM (after_image-permitted)
  THEN RAISE EXCEPTION 'Seed text redaction changes protected facts'; END IF;
  FOR field IN SELECT column_name,mode FROM privacy_owner.seed_text_columns WHERE table_name=target_table LOOP
    IF (before_image->field.column_name) IS DISTINCT FROM (after_image->field.column_name) THEN
      IF field.mode='text' AND (jsonb_typeof(before_image->field.column_name) IS DISTINCT FROM 'string'
        OR jsonb_typeof(after_image->field.column_name) IS DISTINCT FROM 'string')
      THEN RAISE EXCEPTION 'Seed text redaction changes field shape'; END IF;
      IF field.mode='text-array' THEN
        IF jsonb_typeof(before_image->field.column_name) IS DISTINCT FROM 'array'
          OR jsonb_typeof(after_image->field.column_name) IS DISTINCT FROM 'array'
        THEN RAISE EXCEPTION 'Seed text redaction changes field shape'; END IF;
        IF jsonb_array_length(before_image->field.column_name) <> jsonb_array_length(after_image->field.column_name)
          OR EXISTS (SELECT 1 FROM jsonb_array_elements(after_image->field.column_name) e WHERE jsonb_typeof(e) <> 'string')
        THEN RAISE EXCEPTION 'Seed text redaction changes field shape'; END IF;
      END IF;
    END IF;
  END LOOP;
  DELETE FROM privacy_owner.seed_text_redactions r USING public.privacy_requests p
    WHERE r.table_name=target_table AND r.row_id=(before_image->>'id')::uuid
      AND r.organization_id=before_image->>'organization_id'
      AND r.collection_id=coalesce(before_image->>'collection_id',before_image->>'id')::uuid
      AND r.before_row=before_image AND r.after_row=after_image
      AND p.id=r.case_id AND p.kind='erasure' AND p.status='approved'
      AND p.decided_by IS NOT NULL AND length(trim(p.decision_reason))>0;
  IF NOT FOUND THEN RAISE EXCEPTION 'Seed text redaction authorization mismatch'; END IF;
  RETURN true;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION privacy_owner.consume_seed_text_redaction(text,jsonb,jsonb) FROM PUBLIC,equipment_runtime;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.forbid_seed_history_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP='UPDATE'
    AND current_user = pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid=TG_RELID))
  THEN
    IF privacy_owner.consume_seed_text_redaction(TG_TABLE_NAME,to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW; END IF;
  END IF;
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
CREATE OR REPLACE FUNCTION public.forbid_seed_identity_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP='UPDATE'
    AND current_user = pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid=TG_RELID))
  THEN
    IF privacy_owner.consume_seed_text_redaction(TG_TABLE_NAME,to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW; END IF;
  END IF;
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
