CREATE TABLE "scheduled_task_leases" (
	"task_name" text PRIMARY KEY NOT NULL,
	"holder" uuid NOT NULL,
	"claimed_at" timestamp NOT NULL
);
