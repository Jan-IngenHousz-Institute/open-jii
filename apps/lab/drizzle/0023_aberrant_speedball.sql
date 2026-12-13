CREATE TABLE "account_connection_challenges" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"session_id" text NOT NULL,
	"subject" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_connection_challenges_session_id_unique" UNIQUE("session_id")
);
--> statement-breakpoint
CREATE TABLE "account_connections" (
	"user_id" text PRIMARY KEY NOT NULL,
	"github_account_id" text,
	"openjii_account_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_connections_github_account_id_unique" UNIQUE("github_account_id"),
	CONSTRAINT "account_connections_openjii_account_id_unique" UNIQUE("openjii_account_id")
);
--> statement-breakpoint
CREATE TABLE "retired_sign_in_identities" (
	"fingerprint" text PRIMARY KEY NOT NULL,
	"provider_id" text NOT NULL,
	"retired_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "session" ADD COLUMN "auth_account_id" text;--> statement-breakpoint
ALTER TABLE "account_connection_challenges" ADD CONSTRAINT "account_connection_challenges_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_connection_challenges" ADD CONSTRAINT "account_connection_challenges_session_id_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_connections" ADD CONSTRAINT "account_connections_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_connections" ADD CONSTRAINT "account_connections_github_account_id_account_id_fk" FOREIGN KEY ("github_account_id") REFERENCES "public"."account"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_connections" ADD CONSTRAINT "account_connections_openjii_account_id_account_id_fk" FOREIGN KEY ("openjii_account_id") REFERENCES "public"."account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_connection_challenges_expiry_idx" ON "account_connection_challenges" USING btree ("expires_at");--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_auth_account_id_account_id_fk" FOREIGN KEY ("auth_account_id") REFERENCES "public"."account"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
-- Bind legacy sessions only when their original provider is unambiguous.
UPDATE "session" AS sess SET auth_account_id = identity.id
FROM (SELECT user_id, min(id) AS id FROM "account"
 GROUP BY user_id HAVING count(*) = 1 AND bool_and(provider_id IN ('github', 'openjii'))) AS identity
WHERE sess.user_id = identity.user_id AND sess.auth_account_id IS NULL;
--> statement-breakpoint
REVOKE UPDATE, DELETE ON retired_sign_in_identities FROM equipment_runtime;
