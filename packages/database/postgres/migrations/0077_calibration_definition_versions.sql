CREATE TABLE "calibration_definition_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"definition_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"capture_procedure" jsonb NOT NULL,
	"script" text NOT NULL,
	"output_schema" jsonb NOT NULL,
	"min_firmware_version" varchar(32),
	"created_at" timestamp DEFAULT (now() AT TIME ZONE 'UTC') NOT NULL,
	"updated_at" timestamp DEFAULT (now() AT TIME ZONE 'UTC') NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "calibration_definition_versions_definition_version_uniq" UNIQUE("definition_id","version")
);
--> statement-breakpoint
ALTER TABLE "calibration_runs" ADD COLUMN "definition_version_id" uuid;--> statement-breakpoint
ALTER TABLE "calibration_definition_versions" ADD CONSTRAINT "calibration_definition_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calibration_definition_versions" ADD CONSTRAINT "calibration_definition_versions_definition_fk" FOREIGN KEY ("definition_id") REFERENCES "public"."calibration_definitions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "calibration_definition_versions_definition_id_idx" ON "calibration_definition_versions" USING btree ("definition_id");--> statement-breakpoint
ALTER TABLE "calibration_runs" ADD CONSTRAINT "calibration_runs_definition_version_fk" FOREIGN KEY ("definition_version_id") REFERENCES "public"."calibration_definition_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "calibration_runs_definition_version_id_idx" ON "calibration_runs" USING btree ("definition_version_id");--> statement-breakpoint
-- Hand-added backfill. A calibration with a run that produced coefficients is released as
-- its current version, dated at its first run and released by its creator. Computed and
-- approved runs did; a rejected run did only if a block computed, since failed runs are
-- rejected too. Every other calibration stays a draft, and its runs test runs.
INSERT INTO "calibration_definition_versions" ("definition_id", "version", "capture_procedure", "script", "output_schema", "min_firmware_version", "created_by", "created_at", "updated_at")
SELECT d."id", d."version", d."capture_procedure", d."script", d."output_schema", d."min_firmware_version", d."created_by", first_run."created_at", first_run."created_at"
FROM "calibration_definitions" d
JOIN (
  SELECT "definition_id", min("created_at") AS "created_at"
  FROM "calibration_runs"
  GROUP BY "definition_id"
) first_run ON first_run."definition_id" = d."id"
WHERE EXISTS (
  SELECT 1 FROM "calibration_runs" r
  WHERE r."definition_id" = d."id"
    AND (
      r."status" IN ('computed', 'approved')
      OR (
        r."status" = 'rejected'
        AND jsonb_path_exists(r."blocks", '$.* ? (@.status == "computed")')
      )
    )
);--> statement-breakpoint
UPDATE "calibration_runs" r
SET "definition_version_id" = v."id"
FROM "calibration_definition_versions" v
WHERE v."definition_id" = r."definition_id";
