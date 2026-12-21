CREATE TYPE "public"."device_action_channel" AS ENUM('bench', 'air');--> statement-breakpoint
CREATE TYPE "public"."device_action_kind" AS ENUM('flash', 'credentials', 'configuration', 'check');--> statement-breakpoint
CREATE TYPE "public"."device_action_outcome" AS ENUM('started', 'succeeded', 'failed');--> statement-breakpoint
CREATE TABLE "device_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"device_id" uuid NOT NULL,
	"kind" "device_action_kind" NOT NULL,
	"channel" "device_action_channel" NOT NULL,
	"performed_by" uuid NOT NULL,
	"written" jsonb NOT NULL,
	"outcome" "device_action_outcome" DEFAULT 'started' NOT NULL,
	"failure" jsonb,
	"started_at" timestamp DEFAULT (now() AT TIME ZONE 'UTC') NOT NULL,
	"finished_at" timestamp,
	CONSTRAINT "device_actions_failure_check" CHECK (("device_actions"."outcome" = 'failed') = ("device_actions"."failure" IS NOT NULL)),
	CONSTRAINT "device_actions_finished_at_check" CHECK (("device_actions"."outcome" = 'started') = ("device_actions"."finished_at" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "device_actions" ADD CONSTRAINT "device_actions_device_id_iot_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."iot_devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_actions" ADD CONSTRAINT "device_actions_performed_by_users_id_fk" FOREIGN KEY ("performed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "device_actions_device_id_kind_started_at_idx" ON "device_actions" USING btree ("device_id","kind","started_at");