CREATE TABLE "telemetry_privacy_suppressions" (
	"identifier_hash" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
REVOKE ALL ON public.telemetry_privacy_suppressions FROM equipment_runtime, PUBLIC;
--> statement-breakpoint
GRANT SELECT ON public.telemetry_privacy_suppressions TO equipment_runtime;
