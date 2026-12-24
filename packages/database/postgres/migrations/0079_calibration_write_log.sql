CREATE TABLE "device_calibration_writes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"calibration_id" uuid NOT NULL,
	"write_id" uuid NOT NULL,
	"reported_by" uuid,
	"reported_at" timestamp DEFAULT (now() AT TIME ZONE 'UTC') NOT NULL,
	"reported_serial" text,
	"results" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "device_calibration_writes" ADD CONSTRAINT "device_calibration_writes_calibration_id_device_calibrations_id_fk" FOREIGN KEY ("calibration_id") REFERENCES "public"."device_calibrations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_calibration_writes" ADD CONSTRAINT "device_calibration_writes_reported_by_users_id_fk" FOREIGN KEY ("reported_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "device_calibration_writes_calibration_write_uniq" ON "device_calibration_writes" USING btree ("calibration_id","write_id");--> statement-breakpoint
INSERT INTO "device_calibration_writes" ("calibration_id", "write_id", "reported_by", "reported_at", "reported_serial", "results")
SELECT "id", gen_random_uuid(), NULL, "written_to_device_at", "written_serial", coalesce("write_results", '{}'::jsonb)
FROM "device_calibrations"
WHERE "written_to_device_at" IS NOT NULL;--> statement-breakpoint
-- A later approval replaces only the blocks it holds. A written time stands when every block that
-- did not verify was replaced while one that did was still in force.
WITH "applied_blocks" AS (
  SELECT dc."id",
    (dc."write_results" -> block.name ->> 'verified') IS NOT DISTINCT FROM 'true' AS "is_verified",
    coalesce(
      (
        SELECT min(later."valid_from")
        FROM "device_calibrations" AS later
        WHERE later."device_id" = dc."device_id"
          AND later."valid_from" > dc."valid_from"
          AND later."blocks" ? block.name
      ),
      'infinity'
    ) AS "replaced_at"
  FROM "device_calibrations" AS dc, jsonb_object_keys(dc."blocks") AS block(name)
  WHERE dc."written_to_device_at" IS NOT NULL
), "incomplete" AS (
  SELECT "id"
  FROM "applied_blocks"
  GROUP BY "id"
  HAVING bool_or(NOT "is_verified")
    AND coalesce(
      max("replaced_at") FILTER (WHERE NOT "is_verified")
        >= max("replaced_at") FILTER (WHERE "is_verified"),
      true
    )
)
UPDATE "device_calibrations" AS dc
SET "written_to_device_at" = NULL, "written_serial" = NULL
FROM "incomplete"
WHERE dc."id" = "incomplete"."id";
