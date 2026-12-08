CREATE TABLE "newsletter_operations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "newsletter_operations_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"kind" text NOT NULL,
	"user_id" uuid,
	"address" text NOT NULL,
	"to_address" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"result" text,
	"abandoned" boolean DEFAULT false NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp DEFAULT (now() AT TIME ZONE 'UTC') NOT NULL,
	"claimed_at" timestamp,
	"last_error" text,
	"created_at" timestamp DEFAULT (now() AT TIME ZONE 'UTC') NOT NULL,
	"updated_at" timestamp DEFAULT (now() AT TIME ZONE 'UTC') NOT NULL,
	CONSTRAINT "newsletter_operations_kind_check" CHECK ("newsletter_operations"."kind" IN ('move', 'subscribe', 'subscribe_pending', 'unsubscribe', 'erase')),
	CONSTRAINT "newsletter_operations_status_check" CHECK ("newsletter_operations"."status" IN ('pending', 'done', 'failed', 'owed')),
	CONSTRAINT "newsletter_operations_to_address_check" CHECK (("newsletter_operations"."kind" = 'move') = ("newsletter_operations"."to_address" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "invitations" ADD COLUMN "invited_email" text;--> statement-breakpoint
ALTER TABLE "organization_invitations" ADD COLUMN "invited_email" text;--> statement-breakpoint
ALTER TABLE "newsletter_operations" ADD CONSTRAINT "newsletter_operations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "newsletter_operations_seq_idx" ON "newsletter_operations" USING btree ("seq");--> statement-breakpoint
CREATE INDEX "newsletter_operations_address_idx" ON "newsletter_operations" USING btree ("address");--> statement-breakpoint
CREATE INDEX "newsletter_operations_to_address_idx" ON "newsletter_operations" USING btree ("to_address");--> statement-breakpoint
CREATE INDEX "newsletter_operations_user_idx" ON "newsletter_operations" USING btree ("user_id");--> statement-breakpoint
-- Not tracked by drizzle-kit. Every writer of newsletter_operations locks the addresses it writes
-- through this function, in one order, so rows on an address commit in the order of their seq.
CREATE FUNCTION lock_newsletter_addresses(addresses text[])
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  address_key integer;
BEGIN
  FOR address_key IN
    SELECT DISTINCT hashtext(lower(address)) FROM unnest(addresses) AS address
    WHERE address IS NOT NULL
    ORDER BY 1
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext('newsletter_operations'), address_key);
  END LOOP;
END;
$$;--> statement-breakpoint
-- The move a changed address owes the newsletter, written in the transaction that changes it. A
-- change of case, to or from a value that is not an address, or to or from the stand-in a deleted
-- account is given, moves nothing.
CREATE FUNCTION record_newsletter_move()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  stand_in text := 'deleted-' || NEW.id || '@example.com';
BEGIN
  IF lower(OLD.email) = lower(NEW.email)
     OR position('@' IN OLD.email) = 0
     OR position('@' IN NEW.email) = 0
     OR OLD.email = stand_in
     OR NEW.email = stand_in THEN
    RETURN NULL;
  END IF;

  PERFORM lock_newsletter_addresses(ARRAY[OLD.email, NEW.email]);
  INSERT INTO newsletter_operations (kind, user_id, address, to_address)
  VALUES ('move', NEW.id, lower(OLD.email), lower(NEW.email));
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER users_record_newsletter_move
AFTER UPDATE OF email ON users
FOR EACH ROW
WHEN (OLD.email IS DISTINCT FROM NEW.email)
EXECUTE FUNCTION record_newsletter_move();
--> statement-breakpoint
-- A closed account keeps the stand-in its deletion gave it. An address change that reaches the
-- row after the deletion committed is refused, so no real address comes back onto it.
CREATE FUNCTION refuse_email_change_on_closed_account()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.email IS DISTINCT FROM 'deleted-' || NEW.id || '@example.com'
     AND EXISTS (SELECT 1 FROM profiles WHERE user_id = NEW.id AND deleted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'The address of a closed account cannot change'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER users_refuse_email_change_on_closed_account
BEFORE UPDATE OF email ON users
FOR EACH ROW
WHEN (OLD.email IS DISTINCT FROM NEW.email)
EXECUTE FUNCTION refuse_email_change_on_closed_account();
