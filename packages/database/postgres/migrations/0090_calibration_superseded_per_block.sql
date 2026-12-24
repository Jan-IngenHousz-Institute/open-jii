DROP INDEX "device_calibrations_active_uniq";--> statement-breakpoint
CREATE INDEX "device_calibrations_device_id_valid_from_idx" ON "device_calibrations" USING btree ("device_id","valid_from");--> statement-breakpoint
ALTER TABLE "device_calibrations" DROP COLUMN "superseded_at";