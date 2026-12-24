SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "assistant_memories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"text" varchar(300) NOT NULL,
	"thread_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_memories_kind" CHECK ("assistant_memories"."kind" IN ('preference', 'correction', 'habit'))
);
--> statement-breakpoint
ALTER TABLE "assistant_memories" ADD CONSTRAINT "assistant_memories_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_memories" ADD CONSTRAINT "assistant_memories_thread_id_assistant_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."assistant_threads"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_preferences" ADD COLUMN "memory_deleted_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "assistant_memories_by_user" ON "assistant_memories" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "assistant_memories_by_thread" ON "assistant_memories" USING btree ("thread_id");