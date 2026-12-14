ALTER TABLE "organization_members" ADD COLUMN "show_on_profile" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "position" varchar(120);--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "affiliation" varchar(200);--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "country" varchar(2);--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "links" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "research_interests" text[] DEFAULT '{}'::text[] NOT NULL;