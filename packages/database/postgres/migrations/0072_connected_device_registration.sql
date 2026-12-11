ALTER TYPE "public"."sensor_family" ADD VALUE 'co2dot' BEFORE 'mobile';--> statement-breakpoint
CREATE TABLE "iot_certificate_revocations" (
	"certificate_id" text PRIMARY KEY NOT NULL,
	"certificate_arn" text NOT NULL,
	"device_id" uuid NOT NULL,
	"thing_name" text NOT NULL,
	"thing_arn" text,
	"retry_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "iot_thing_cleanup_claims" (
	"thing_name" text PRIMARY KEY NOT NULL,
	"token" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "iot_devices" ALTER COLUMN "thing_arn" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "iot_devices" ADD COLUMN "thing_lifecycle" text;--> statement-breakpoint
ALTER TABLE "iot_devices" ADD COLUMN "thing_claim_token" uuid;--> statement-breakpoint
ALTER TABLE "iot_devices" ADD COLUMN "thing_claim_expires_at" timestamp with time zone;--> statement-breakpoint
DO $$
DECLARE
  collision text;
BEGIN
  SELECT lower(translate(btrim("serial_number"), ':-', ''))
    INTO collision
    FROM "iot_devices"
   WHERE btrim("serial_number") ~* '^(?:[0-9a-f]{12}|[0-9a-f]{2}(?:[:-][0-9a-f]{2}){5})$'
   GROUP BY 1
  HAVING count(*) > 1
   ORDER BY 1
   LIMIT 1;

  IF collision IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot normalize IoT device serials: multiple registrations use MAC %', collision
      USING HINT = 'Resolve the duplicate registrations before retrying migration 0071.';
  END IF;

  -- Drizzle runs pending migrations in one transaction. If 0069's enum addition
  -- is still unsafe to use, create the type with all its values in one statement.
  BEGIN
    PERFORM 'device'::"public"."experiment_data_record_type";
  EXCEPTION WHEN unsafe_new_enum_value_usage THEN
    ALTER TABLE "experiment_data_outbox" DROP CONSTRAINT "experiment_data_outbox_experiment_check";
    ALTER TYPE "public"."experiment_data_record_type" RENAME TO "experiment_data_record_type_old";
    CREATE TYPE "public"."experiment_data_record_type" AS ENUM ('annotation', 'metadata_sheet', 'contributor', 'device');
    ALTER TABLE "experiment_data_outbox" ALTER COLUMN "record_type" TYPE "public"."experiment_data_record_type"
      USING "record_type"::text::"public"."experiment_data_record_type";
    DROP TYPE "public"."experiment_data_record_type_old";
    ALTER TABLE "experiment_data_outbox" ADD CONSTRAINT "experiment_data_outbox_experiment_check"
      CHECK (("experiment_id" IS NOT NULL) = ("record_type" IN ('annotation', 'metadata_sheet')));
  END;
END $$;--> statement-breakpoint
WITH normalized_devices AS (
  UPDATE "iot_devices"
     SET "serial_number" = lower(translate(btrim("serial_number"), ':-', ''))
   WHERE btrim("serial_number") ~* '^(?:[0-9a-f]{12}|[0-9a-f]{2}(?:[:-][0-9a-f]{2}){5})$'
     AND "serial_number" <> lower(translate(btrim("serial_number"), ':-', ''))
  RETURNING "id"
)
INSERT INTO "experiment_data_outbox" ("record_type", "record_id", "destination")
SELECT 'device', "id", 'lakehouse' FROM normalized_devices
ON CONFLICT ("record_type", "record_id", "destination") WHERE "claimed_at" IS NULL
DO UPDATE SET "next_attempt_at" = NOW() AT TIME ZONE 'UTC';--> statement-breakpoint
ALTER TABLE "iot_devices" ADD CONSTRAINT "iot_devices_canonical_serial" CHECK (btrim("iot_devices"."serial_number") !~* '^(?:[0-9a-f]{12}|[0-9a-f]{2}(?:[:-][0-9a-f]{2}){5})$'
        or "iot_devices"."serial_number" = lower(translate(btrim("iot_devices"."serial_number"), ':-', '')));
