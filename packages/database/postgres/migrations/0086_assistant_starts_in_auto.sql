SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "assistant_preferences" ALTER COLUMN "allow_changes" SET DEFAULT true;