CREATE TABLE "assistant_deleted_threads" (
	"thread_id" uuid PRIMARY KEY NOT NULL,
	"deleted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assistant_turn_events" (
	"turn_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"event" jsonb NOT NULL,
	CONSTRAINT "assistant_turn_events_key" PRIMARY KEY("turn_id","position")
);
--> statement-breakpoint
CREATE TABLE "assistant_usage_days" (
	"user_id" uuid NOT NULL,
	"day" date NOT NULL,
	"questions" integer NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"cached_input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cost_micro_usd" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "assistant_usage_days_key" PRIMARY KEY("user_id","day")
);
--> statement-breakpoint
ALTER TABLE "assistant_turns" DROP CONSTRAINT "assistant_turns_failure_reason";--> statement-breakpoint
ALTER TABLE "assistant_threads" ALTER COLUMN "id" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "assistant_turns" ALTER COLUMN "id" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "assistant_turns" ADD COLUMN "effort" text NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_turns" ADD COLUMN "lease_id" uuid;--> statement-breakpoint
ALTER TABLE "assistant_turns" ADD COLUMN "lease_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "assistant_turns" ADD COLUMN "input_tokens" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_turns" ADD COLUMN "cached_input_tokens" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_turns" ADD COLUMN "output_tokens" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_turns" ADD COLUMN "cost_micro_usd" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_turns" ADD COLUMN "is_usage_estimated" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_turn_events" ADD CONSTRAINT "assistant_turn_events_turn_id_assistant_turns_id_fk" FOREIGN KEY ("turn_id") REFERENCES "public"."assistant_turns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_usage_days" ADD CONSTRAINT "assistant_usage_days_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "assistant_turns_one_running" ON "assistant_turns" USING btree ("thread_id") WHERE state = 'running';--> statement-breakpoint
CREATE INDEX "assistant_turns_by_finish" ON "assistant_turns" USING btree ("finished_at");--> statement-breakpoint
ALTER TABLE "assistant_turns" ADD CONSTRAINT "assistant_turns_lease" CHECK (num_nonnulls("assistant_turns"."lease_id", "assistant_turns"."lease_expires_at") = CASE WHEN "assistant_turns"."state" = 'running' THEN 2 ELSE 0 END);--> statement-breakpoint
ALTER TABLE "assistant_turns" ADD CONSTRAINT "assistant_turns_failure_reason" CHECK ("assistant_turns"."failure_reason" IN ('provider_error', 'provider_refused', 'time_limit', 'session_ended', 'interrupted', 'answer_too_long'));