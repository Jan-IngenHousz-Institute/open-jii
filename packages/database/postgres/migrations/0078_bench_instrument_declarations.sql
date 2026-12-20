CREATE TYPE "public"."bench_instrument_line_ending" AS ENUM('lf', 'crlf', 'cr');--> statement-breakpoint
CREATE TABLE "bench_instrument_declaration_revisions" (
	"declaration_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"name" varchar(100) NOT NULL,
	"identity_command" varchar(200) NOT NULL,
	"identity_text" varchar(64) NOT NULL,
	"baud_rate" integer NOT NULL,
	"line_ending" "bench_instrument_line_ending" NOT NULL,
	"setpoints" jsonb NOT NULL,
	"readings" jsonb NOT NULL,
	"safe_command" varchar(200) NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp DEFAULT (now() AT TIME ZONE 'UTC') NOT NULL,
	CONSTRAINT "bench_instrument_declaration_revisions_pk" PRIMARY KEY("declaration_id","revision"),
	CONSTRAINT "bench_instrument_declaration_revisions_revision_check" CHECK ("bench_instrument_declaration_revisions"."revision" > 0)
);
--> statement-breakpoint
CREATE TABLE "bench_instrument_declarations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp DEFAULT (now() AT TIME ZONE 'UTC') NOT NULL,
	"updated_at" timestamp DEFAULT (now() AT TIME ZONE 'UTC') NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bench_instrument_declaration_revisions" ADD CONSTRAINT "bench_instrument_declaration_revisions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bench_instrument_declaration_revisions" ADD CONSTRAINT "bench_instrument_declaration_revisions_declaration_fk" FOREIGN KEY ("declaration_id") REFERENCES "public"."bench_instrument_declarations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bench_instrument_declarations" ADD CONSTRAINT "bench_instrument_declarations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bench_instrument_declarations" ADD CONSTRAINT "bench_instrument_declarations_organization_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bench_instrument_declarations_organization_id_idx" ON "bench_instrument_declarations" USING btree ("organization_id");