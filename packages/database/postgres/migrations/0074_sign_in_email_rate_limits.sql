CREATE TABLE "sign_in_email_rate_limits" (
	"key" text PRIMARY KEY NOT NULL,
	"count" integer NOT NULL,
	"started_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE INDEX "sign_in_email_rate_limits_started_at_idx" ON "sign_in_email_rate_limits" USING btree ("started_at");