CREATE TABLE "access_requests" (
	"user_id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"organisation" text NOT NULL,
	"reason" text NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	"decision_reason" text
);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "access_status" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "access_requests" ADD CONSTRAINT "access_requests_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_access_status_check" CHECK ("user"."access_status" IN ('pending', 'approved', 'rejected', 'revoked'));
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "access_backfill_pending" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
-- Only pre-existing accounts are eligible for db:bootstrap's one-time decision.
-- Membership stays pending until the current TypeScript preapproval policy runs.
UPDATE "user" SET "access_backfill_pending" = true;
