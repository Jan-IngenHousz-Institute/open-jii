ALTER TABLE "bench_instrument_declarations" DROP CONSTRAINT "bench_instrument_declarations_organization_fk";
--> statement-breakpoint
ALTER TABLE "bench_instrument_declarations" ALTER COLUMN "organization_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "bench_instrument_declarations" ADD CONSTRAINT "bench_instrument_declarations_organization_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;