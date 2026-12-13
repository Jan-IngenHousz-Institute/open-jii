CREATE TABLE "privacy_owner"."retention_decisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"set_id" uuid NOT NULL,
	"subject_kind" text NOT NULL,
	"subject_id" text NOT NULL,
	"kind" text NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"supersedes" uuid,
	"decision" jsonb NOT NULL,
	CONSTRAINT "retention_subject_kind" CHECK ("privacy_owner"."retention_decisions"."subject_kind" in ('account','person')),
	CONSTRAINT "retention_decision_kind" CHECK ("privacy_owner"."retention_decisions"."kind" in ('retain','erase_account','redact_person'))
);
--> statement-breakpoint
CREATE TABLE "privacy_owner"."retention_outcomes" (
	"decision_id" uuid PRIMARY KEY NOT NULL,
	"operator_id" text NOT NULL,
	"completed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"counts" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "privacy_owner"."retention_sets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"schema_version" integer NOT NULL,
	"object_version" text NOT NULL,
	"manifest_digest" text NOT NULL,
	"canonical" text NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"registered_by" text NOT NULL,
	"registered_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "retention_schema_version" CHECK ("privacy_owner"."retention_sets"."schema_version"=1),
	CONSTRAINT "retention_manifest_size" CHECK (octet_length("privacy_owner"."retention_sets"."canonical") <= 262144),
	CONSTRAINT "retention_digest" CHECK ("privacy_owner"."retention_sets"."manifest_digest" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint
ALTER TABLE "privacy_owner"."retention_decisions" ADD CONSTRAINT "retention_decisions_set_id_retention_sets_id_fk" FOREIGN KEY ("set_id") REFERENCES "privacy_owner"."retention_sets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privacy_owner"."retention_decisions" ADD CONSTRAINT "retention_supersedes_fk" FOREIGN KEY ("supersedes") REFERENCES "privacy_owner"."retention_decisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privacy_owner"."retention_outcomes" ADD CONSTRAINT "retention_outcomes_decision_id_retention_decisions_id_fk" FOREIGN KEY ("decision_id") REFERENCES "privacy_owner"."retention_decisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "retention_subject_idx" ON "privacy_owner"."retention_decisions" USING btree ("subject_kind","subject_id");--> statement-breakpoint
CREATE INDEX "retention_due_idx" ON "privacy_owner"."retention_decisions" USING btree ("due_at");--> statement-breakpoint
CREATE UNIQUE INDEX "retention_supersedes_unique" ON "privacy_owner"."retention_decisions" USING btree ("supersedes");
--> statement-breakpoint
-- The schema predates Drizzle's model; it already exists from migration 0007.
REVOKE ALL ON SCHEMA privacy_owner FROM PUBLIC, equipment_runtime;
--> statement-breakpoint
REVOKE ALL ON privacy_owner.retention_sets, privacy_owner.retention_decisions, privacy_owner.retention_outcomes FROM PUBLIC, equipment_runtime;
--> statement-breakpoint
CREATE FUNCTION privacy_owner.immutable_retention_record() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN RAISE EXCEPTION 'Retention ledger records are immutable'; END;
$$;
--> statement-breakpoint
CREATE TRIGGER retention_sets_immutable BEFORE UPDATE OR DELETE ON privacy_owner.retention_sets FOR EACH ROW EXECUTE FUNCTION privacy_owner.immutable_retention_record();
--> statement-breakpoint
CREATE TRIGGER retention_decisions_immutable BEFORE UPDATE OR DELETE ON privacy_owner.retention_decisions FOR EACH ROW EXECUTE FUNCTION privacy_owner.immutable_retention_record();
--> statement-breakpoint
CREATE TRIGGER retention_outcomes_immutable BEFORE UPDATE OR DELETE ON privacy_owner.retention_outcomes FOR EACH ROW EXECUTE FUNCTION privacy_owner.immutable_retention_record();
--> statement-breakpoint
-- A bounded aggregate is the runtime's entire view of the private ledger.
CREATE VIEW public.retention_due_summary AS
SELECT count(*) FILTER (WHERE kind = 'retain')::integer AS reviews,
       count(*) FILTER (WHERE kind <> 'retain')::integer AS deletions,
       count(*) > 1000 AS overflow
FROM (
 SELECT d.kind FROM privacy_owner.retention_decisions d
 WHERE d.due_at <= now()
 AND NOT EXISTS (SELECT 1 FROM privacy_owner.retention_decisions n WHERE n.supersedes = d.id)
 AND (d.kind = 'retain' OR NOT EXISTS (SELECT 1 FROM privacy_owner.retention_outcomes o WHERE o.decision_id = d.id))
 LIMIT 1001
) due;
--> statement-breakpoint
REVOKE ALL ON public.retention_due_summary FROM PUBLIC, equipment_runtime;
--> statement-breakpoint
GRANT SELECT ON public.retention_due_summary TO equipment_runtime;
--> statement-breakpoint
-- A non-account decision never fabricates an account privacy request.
ALTER TABLE privacy_owner.event_redactions
 ALTER COLUMN case_id DROP NOT NULL,
 ADD COLUMN decision_id uuid REFERENCES privacy_owner.retention_decisions(id),
 ADD CONSTRAINT event_redaction_one_authority CHECK (num_nonnulls(case_id,decision_id)=1);
--> statement-breakpoint
ALTER TABLE privacy_owner.seed_text_redactions
 ALTER COLUMN case_id DROP NOT NULL,
 ADD COLUMN decision_id uuid REFERENCES privacy_owner.retention_decisions(id),
 ADD CONSTRAINT seed_text_redaction_one_authority CHECK (num_nonnulls(case_id,decision_id)=1);
--> statement-breakpoint
CREATE FUNCTION privacy_owner.current_person_redaction(target uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT EXISTS (
  SELECT 1 FROM privacy_owner.retention_decisions d
  WHERE d.id=target AND d.kind='redact_person' AND d.subject_kind='person'
    AND d.decision->>'kind'='redact_person' AND d.decision->>'approved'='true'
    AND d.decision#>>'{subject,kind}'='person'
    AND d.decision#>>'{subject,id}'=d.subject_id
    AND length(d.decision->>'approvedBy')>0 AND d.due_at<=now()
    AND NOT EXISTS(SELECT 1 FROM privacy_owner.retention_decisions n WHERE n.supersedes=d.id)
    AND NOT EXISTS(SELECT 1 FROM privacy_owner.retention_outcomes o WHERE o.decision_id=d.id)
 );
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION privacy_owner.current_person_redaction(uuid) FROM PUBLIC,equipment_runtime;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION privacy_owner.consume_seed_text_redaction(target_table text, before_image jsonb, after_image jsonb)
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
  DELETE FROM privacy_owner.seed_text_redactions r
    WHERE r.table_name=target_table AND r.row_id=(before_image->>'id')::uuid
      AND r.organization_id=before_image->>'organization_id'
      AND r.collection_id=coalesce(before_image->>'collection_id',before_image->>'id')::uuid
      AND r.before_row=before_image AND r.after_row=after_image
      AND (
        (r.case_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.privacy_requests p
          WHERE p.id=r.case_id AND p.kind='erasure' AND p.status='approved'
            AND p.decided_by IS NOT NULL AND length(trim(p.decision_reason))>0))
        OR (r.decision_id IS NOT NULL AND privacy_owner.current_person_redaction(r.decision_id))
      );
  IF NOT FOUND THEN RAISE EXCEPTION 'Seed text redaction authorization mismatch'; END IF;
  RETURN true;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.forbid_event_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP='UPDATE'
  AND current_user=pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid='public.events'::regclass))
  AND ROW(NEW.id,NEW.asset_id,NEW.ts,NEW.kind) IS NOT DISTINCT FROM ROW(OLD.id,OLD.asset_id,OLD.ts,OLD.kind)
 THEN
  DELETE FROM privacy_owner.event_redactions r
   WHERE r.event_id=OLD.id AND r.actor=NEW.actor AND r.payload=NEW.payload
    AND (
      (r.case_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.privacy_requests p
        WHERE p.id=r.case_id AND p.kind='erasure' AND p.status='approved'))
      OR (r.decision_id IS NOT NULL AND NEW.actor=OLD.actor
        AND privacy_owner.current_person_redaction(r.decision_id))
    );
  IF FOUND THEN RETURN NEW; END IF;
 END IF;
 RAISE EXCEPTION 'Events are append-only';
END;
$$;
