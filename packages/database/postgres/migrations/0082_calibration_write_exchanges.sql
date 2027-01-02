ALTER TABLE "device_calibration_writes" ADD COLUMN "exchanges" jsonb;--> statement-breakpoint
ALTER TABLE "calibration_runs" DROP COLUMN "payload_s3_key";