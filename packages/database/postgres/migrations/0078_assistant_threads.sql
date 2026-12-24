CREATE TABLE "assistant_preferences" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"allow_changes" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assistant_threads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"title" varchar(120) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone DEFAULT now() NOT NULL,
	"feedback" text,
	"feedback_improvement" varchar(1000),
	"feedback_at" timestamp with time zone,
	CONSTRAINT "assistant_threads_feedback" CHECK ("assistant_threads"."feedback" IN ('yes', 'no', 'dismissed')),
	CONSTRAINT "assistant_threads_feedback_at" CHECK (("assistant_threads"."feedback" IS NULL) = ("assistant_threads"."feedback_at" IS NULL)),
	CONSTRAINT "assistant_threads_feedback_improvement" CHECK ("assistant_threads"."feedback_improvement" IS NULL OR ("assistant_threads"."feedback" IS NOT NULL AND "assistant_threads"."feedback" <> 'dismissed'))
);
--> statement-breakpoint
CREATE TABLE "assistant_turns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"question" text NOT NULL,
	"state" text DEFAULT 'running' NOT NULL,
	"failure_reason" text,
	"answer" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"model" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "assistant_turns_position" UNIQUE("thread_id","position"),
	CONSTRAINT "assistant_turns_state" CHECK ("assistant_turns"."state" IN ('running', 'succeeded', 'stopped', 'failed')),
	CONSTRAINT "assistant_turns_failure_reason" CHECK ("assistant_turns"."failure_reason" IN ('provider_error', 'time_limit', 'session_ended', 'interrupted', 'answer_too_long')),
	CONSTRAINT "assistant_turns_failed_with_reason" CHECK (("assistant_turns"."state" = 'failed') = ("assistant_turns"."failure_reason" IS NOT NULL)),
	CONSTRAINT "assistant_turns_finished_at" CHECK (("assistant_turns"."state" = 'running') = ("assistant_turns"."finished_at" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "assistant_preferences" ADD CONSTRAINT "assistant_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_threads" ADD CONSTRAINT "assistant_threads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_turns" ADD CONSTRAINT "assistant_turns_thread_id_assistant_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."assistant_threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assistant_threads_by_last_use" ON "assistant_threads" USING btree ("user_id","last_used_at","id");