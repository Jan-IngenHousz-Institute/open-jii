ALTER TABLE "assistant_turns" ADD COLUMN "page_type" text;--> statement-breakpoint
ALTER TABLE "assistant_turns" ADD COLUMN "page_id" uuid;--> statement-breakpoint
ALTER TABLE "assistant_turns" ADD COLUMN "instructions_version" integer;--> statement-breakpoint
ALTER TABLE "assistant_turns" ADD CONSTRAINT "assistant_turns_page" CHECK (num_nonnulls("assistant_turns"."page_type", "assistant_turns"."page_id") IN (0, 2) AND "assistant_turns"."page_type" IN ('experiment', 'protocol', 'macro', 'workbook', 'dashboard'));