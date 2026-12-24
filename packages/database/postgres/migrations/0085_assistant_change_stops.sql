SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "assistant_changes" ADD COLUMN "stop_reason" text;--> statement-breakpoint
ALTER TABLE "assistant_changes" ADD COLUMN "stop_sentence" text;--> statement-breakpoint
ALTER TABLE "assistant_changes" ADD CONSTRAINT "assistant_changes_stop_reason" CHECK ("assistant_changes"."stop_reason" IN ('not_asked', 'other_item', 'other_value', 'more_than_asked', 'unclear', 'unchecked'));