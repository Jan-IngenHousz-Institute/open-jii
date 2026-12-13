ALTER TABLE "proposal_lines" DROP CONSTRAINT "proposal_line_override_reason";--> statement-breakpoint
DROP INDEX "proposal_line_asset_unique";--> statement-breakpoint
DROP INDEX "proposal_line_consumable_unique";--> statement-breakpoint
ALTER TABLE "proposal_lines" ADD COLUMN "admin_added" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "proposal_line_asset_unique" ON "proposal_lines" USING btree ("proposal_id","site_id","type_id") WHERE "proposal_lines"."item_kind" = 'asset_type' AND NOT "proposal_lines"."admin_added";--> statement-breakpoint
CREATE UNIQUE INDEX "proposal_line_consumable_unique" ON "proposal_lines" USING btree ("proposal_id","site_id","consumable_key") WHERE "proposal_lines"."item_kind" = 'consumable' AND NOT "proposal_lines"."admin_added";--> statement-breakpoint
ALTER TABLE "proposal_lines" ADD CONSTRAINT "proposal_line_override_reason" CHECK ("proposal_lines"."admin_added" OR "proposal_lines"."requested_quantity" = "proposal_lines"."suggested_quantity" OR length(trim("proposal_lines"."researcher_reason")) > 0);