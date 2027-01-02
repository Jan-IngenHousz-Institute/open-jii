ALTER TABLE "iot_devices" ADD COLUMN "bench_reference_at" timestamp;--> statement-breakpoint
ALTER TABLE "iot_devices" ADD COLUMN "bench_reference_by" uuid;--> statement-breakpoint
ALTER TABLE "iot_devices" ADD CONSTRAINT "iot_devices_bench_reference_by_users_id_fk" FOREIGN KEY ("bench_reference_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;