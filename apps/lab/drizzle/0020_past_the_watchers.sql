CREATE TABLE "seed_stock_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"collection_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"sequence" bigint GENERATED ALWAYS AS IDENTITY (sequence name "seed_stock_movements_sequence_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"packet_id" uuid NOT NULL,
	"command_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"unit" text NOT NULL,
	"delta" numeric(20, 3) NOT NULL,
	"before_amount" numeric(20, 3),
	"after_amount" numeric(20, 3) NOT NULL,
	"corrects_movement_id" uuid,
	"reason" text NOT NULL,
	CONSTRAINT "seed_stock_scope" UNIQUE("organization_id","collection_id","id"),
	CONSTRAINT "seed_stock_packet_scope" UNIQUE("organization_id","collection_id","packet_id","id"),
	CONSTRAINT "seed_stock_kind" CHECK ("seed_stock_movements"."kind" in ('receipt','withdrawal','correction')),
	CONSTRAINT "seed_stock_unit" CHECK ("seed_stock_movements"."unit" in ('grams','seeds')),
	CONSTRAINT "seed_stock_reason" CHECK (length(trim("seed_stock_movements"."reason")) between 1 and 2000),
	CONSTRAINT "seed_stock_nonnegative" CHECK ("seed_stock_movements"."after_amount" >= 0 and ("seed_stock_movements"."before_amount" is null or "seed_stock_movements"."before_amount" >= 0)),
	CONSTRAINT "seed_stock_integral" CHECK ("seed_stock_movements"."unit" <> 'seeds' or ("seed_stock_movements"."delta" = trunc("seed_stock_movements"."delta") and "seed_stock_movements"."after_amount" = trunc("seed_stock_movements"."after_amount") and ("seed_stock_movements"."before_amount" is null or "seed_stock_movements"."before_amount" = trunc("seed_stock_movements"."before_amount")))),
	CONSTRAINT "seed_stock_arithmetic" CHECK (("seed_stock_movements"."before_amount" is null and "seed_stock_movements"."kind" = 'receipt' and "seed_stock_movements"."after_amount" = "seed_stock_movements"."delta") or ("seed_stock_movements"."before_amount" is not null and "seed_stock_movements"."after_amount" = "seed_stock_movements"."before_amount" + "seed_stock_movements"."delta")),
	CONSTRAINT "seed_stock_direction" CHECK (("seed_stock_movements"."kind" = 'receipt' and "seed_stock_movements"."delta" >= 0 and "seed_stock_movements"."corrects_movement_id" is null) or ("seed_stock_movements"."kind" = 'withdrawal' and "seed_stock_movements"."delta" < 0 and "seed_stock_movements"."corrects_movement_id" is null) or ("seed_stock_movements"."kind" = 'correction' and "seed_stock_movements"."corrects_movement_id" is not null and "seed_stock_movements"."corrects_movement_id" <> "seed_stock_movements"."id"))
);
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON public.seed_stock_movements FROM equipment_runtime, PUBLIC;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.seed_stock_movements TO equipment_runtime;
--> statement-breakpoint
CREATE TRIGGER seed_stock_append_only BEFORE UPDATE OR DELETE ON public.seed_stock_movements
FOR EACH ROW EXECUTE FUNCTION public.forbid_seed_history_mutation();
--> statement-breakpoint
ALTER TABLE "seed_stock_movements" ADD CONSTRAINT "seed_stock_movements_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_stock_movements" ADD CONSTRAINT "seed_stock_movements_organization_id_collection_id_seed_collections_organization_id_id_fk" FOREIGN KEY ("organization_id","collection_id") REFERENCES "public"."seed_collections"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_stock_movements" ADD CONSTRAINT "seed_stock_movements_organization_id_collection_id_packet_id_seed_packets_organization_id_collection_id_id_fk" FOREIGN KEY ("organization_id","collection_id","packet_id") REFERENCES "public"."seed_packets"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_stock_movements" ADD CONSTRAINT "seed_stock_movements_organization_id_collection_id_command_id_seed_commands_organization_id_collection_id_id_fk" FOREIGN KEY ("organization_id","collection_id","command_id") REFERENCES "public"."seed_commands"("organization_id","collection_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_stock_movements" ADD CONSTRAINT "seed_stock_movements_organization_id_collection_id_packet_id_corrects_movement_id_seed_stock_movements_organization_id_collection_id_packet_id_id_fk" FOREIGN KEY ("organization_id","collection_id","packet_id","corrects_movement_id") REFERENCES "public"."seed_stock_movements"("organization_id","collection_id","packet_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "seed_stock_packet_time" ON "seed_stock_movements" USING btree ("organization_id","collection_id","packet_id","sequence");
