ALTER TABLE "proposals" ALTER COLUMN "collect_on" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "proposals" ALTER COLUMN "return_by" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "proposals" ADD COLUMN "draft_state" jsonb;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposal_submitted_dates_check" CHECK ("proposals"."status" IN ('draft','cancelled') OR ("proposals"."collect_on" IS NOT NULL AND "proposals"."return_by" IS NOT NULL));