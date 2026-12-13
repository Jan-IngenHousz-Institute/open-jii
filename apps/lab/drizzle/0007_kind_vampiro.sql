CREATE TABLE "account_closures" (
	"user_id" text PRIMARY KEY NOT NULL,
	"closed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "privacy_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	"decided_by" text,
	"decision_reason" text,
	"review_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	CONSTRAINT "privacy_request_kind" CHECK ("privacy_requests"."kind" in ('closure','erasure')),
	CONSTRAINT "privacy_request_status" CHECK ("privacy_requests"."status" in ('pending','blocked','retained','approved','completed'))
);
--> statement-breakpoint
CREATE TABLE "terms_acceptances" (
	"user_id" text NOT NULL,
	"version" text NOT NULL,
	"accepted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "terms_acceptances_user_id_version_pk" PRIMARY KEY("user_id","version")
);
--> statement-breakpoint
ALTER TABLE "account_closures" ADD CONSTRAINT "account_closures_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privacy_requests" ADD CONSTRAINT "privacy_requests_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privacy_requests" ADD CONSTRAINT "privacy_requests_decided_by_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "terms_acceptances" ADD CONSTRAINT "terms_acceptances_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "privacy_open_case" ON "privacy_requests" USING btree ("user_id","kind") WHERE "privacy_requests"."status" <> 'completed';--> statement-breakpoint
REVOKE UPDATE, DELETE ON public.terms_acceptances, public.account_closures FROM equipment_runtime;
--> statement-breakpoint
-- One-use event authorisations are private to the owner job. No runtime path,
-- SECURITY DEFINER function or trigger-disable switch is exposed.
CREATE SCHEMA privacy_owner;
--> statement-breakpoint
REVOKE ALL ON SCHEMA privacy_owner FROM PUBLIC, equipment_runtime;
--> statement-breakpoint
CREATE TABLE privacy_owner.event_redactions (
  event_id uuid PRIMARY KEY REFERENCES public.events(id),
  case_id uuid NOT NULL REFERENCES public.privacy_requests(id),
  actor text NOT NULL,
  payload jsonb NOT NULL
);
--> statement-breakpoint
REVOKE ALL ON privacy_owner.event_redactions FROM PUBLIC, equipment_runtime;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.forbid_event_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND current_user = pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = 'public.events'::regclass))
    AND ROW(NEW.id, NEW.asset_id, NEW.ts, NEW.kind) IS NOT DISTINCT FROM ROW(OLD.id, OLD.asset_id, OLD.ts, OLD.kind)
  THEN
    DELETE FROM privacy_owner.event_redactions r
    USING public.privacy_requests p
    WHERE r.event_id = OLD.id AND p.id = r.case_id
      AND p.kind = 'erasure' AND p.status = 'approved'
      AND r.actor = NEW.actor AND r.payload = NEW.payload;
    IF FOUND THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'Events are append-only';
END;
$$;

--> statement-breakpoint
ALTER TABLE public.people ADD COLUMN deactivated_at timestamp with time zone;
