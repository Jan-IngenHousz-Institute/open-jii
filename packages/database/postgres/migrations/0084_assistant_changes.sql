SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "assistant_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"turn_id" uuid NOT NULL,
	"call" integer NOT NULL,
	"operation" text NOT NULL,
	"item_type" text,
	"item_id" uuid,
	"item_title" text,
	"input" jsonb NOT NULL,
	"input_digest" text NOT NULL,
	"state" text NOT NULL,
	"problem" text,
	"before" jsonb,
	"revision_before" bigint,
	"revision_after" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "assistant_changes_call" UNIQUE("turn_id","call"),
	CONSTRAINT "assistant_changes_state" CHECK ("assistant_changes"."state" IN ('waiting', 'rejected', 'expired', 'running', 'done', 'partial', 'failed', 'unknown', 'undone')),
	CONSTRAINT "assistant_changes_problem" CHECK ("assistant_changes"."problem" IN ('changed_since', 'no_access', 'refused', 'asked_again'))
);
--> statement-breakpoint
ALTER TABLE "assistant_changes" ADD CONSTRAINT "assistant_changes_turn_id_assistant_turns_id_fk" FOREIGN KEY ("turn_id") REFERENCES "public"."assistant_turns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assistant_changes_by_item" ON "assistant_changes" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "assistant_changes_waiting" ON "assistant_changes" USING btree ("turn_id") WHERE "assistant_changes"."state" = 'waiting';