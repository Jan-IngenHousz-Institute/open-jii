CREATE TABLE "consumables" (
	"key" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kit_parameters" (
	"key" text PRIMARY KEY NOT NULL,
	"value" integer NOT NULL,
	"label" text NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "kit_parameter_nonnegative" CHECK ("kit_parameters"."value" >= 0)
);
--> statement-breakpoint
CREATE TABLE "kit_rules" (
	"key" text PRIMARY KEY NOT NULL,
	"sort_order" integer NOT NULL,
	"settings" jsonb NOT NULL,
	"condition" text NOT NULL,
	"requires_continuous" boolean NOT NULL,
	"item_kind" text NOT NULL,
	"asset_type_key" text,
	"consumable_key" text,
	"basis" text NOT NULL,
	"quantity" integer NOT NULL,
	"reason" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "kit_rule_item_check" CHECK (("kit_rules"."item_kind" = 'asset_type' AND "kit_rules"."asset_type_key" IS NOT NULL AND "kit_rules"."consumable_key" IS NULL) OR ("kit_rules"."item_kind" = 'consumable' AND "kit_rules"."consumable_key" IS NOT NULL AND "kit_rules"."asset_type_key" IS NULL) OR ("kit_rules"."item_kind" IN ('flag','notice') AND "kit_rules"."asset_type_key" IS NULL AND "kit_rules"."consumable_key" IS NULL)),
	CONSTRAINT "kit_rule_quantity_check" CHECK ("kit_rules"."quantity" BETWEEN 1 AND 1000),
	CONSTRAINT "kit_rule_settings_array" CHECK (jsonb_typeof("kit_rules"."settings") = 'array')
);
--> statement-breakpoint
CREATE TABLE "proposal_counters" (
	"key" text PRIMARY KEY NOT NULL,
	"next_value" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "proposal_counter_positive" CHECK ("proposal_counters"."next_value" > 0)
);
--> statement-breakpoint
CREATE TABLE "proposal_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"proposal_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"item_kind" text NOT NULL,
	"type_id" uuid,
	"consumable_key" text,
	"item_name" text NOT NULL,
	"suggested_quantity" integer NOT NULL,
	"requested_quantity" integer NOT NULL,
	"researcher_reason" text DEFAULT '' NOT NULL,
	"rule_reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"rule_keys" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"approved_quantity" integer,
	"team_note" text DEFAULT '' NOT NULL,
	"request_id" uuid,
	"handed_over_at" timestamp with time zone,
	"handed_over_by" text,
	CONSTRAINT "proposal_lines_request_id_unique" UNIQUE("request_id"),
	CONSTRAINT "proposal_line_item_check" CHECK (("proposal_lines"."item_kind" = 'asset_type' AND "proposal_lines"."type_id" IS NOT NULL AND "proposal_lines"."consumable_key" IS NULL) OR ("proposal_lines"."item_kind" = 'consumable' AND "proposal_lines"."consumable_key" IS NOT NULL AND "proposal_lines"."type_id" IS NULL AND "proposal_lines"."request_id" IS NULL)),
	CONSTRAINT "proposal_line_quantity_check" CHECK ("proposal_lines"."suggested_quantity" BETWEEN 0 AND 10000 AND "proposal_lines"."requested_quantity" BETWEEN 0 AND 10000 AND ("proposal_lines"."approved_quantity" IS NULL OR "proposal_lines"."approved_quantity" BETWEEN 0 AND 10000)),
	CONSTRAINT "proposal_line_override_reason" CHECK ("proposal_lines"."requested_quantity" = "proposal_lines"."suggested_quantity" OR length(trim("proposal_lines"."researcher_reason")) > 0),
	CONSTRAINT "proposal_line_decision_note" CHECK ("proposal_lines"."approved_quantity" IS NULL OR "proposal_lines"."approved_quantity" = "proposal_lines"."requested_quantity" OR length(trim("proposal_lines"."team_note")) > 0)
);
--> statement-breakpoint
CREATE TABLE "proposal_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"proposal_id" uuid NOT NULL,
	"author_user_id" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proposal_message_body_check" CHECK (length(trim("proposal_messages"."body")) BETWEEN 1 AND 10000)
);
--> statement-breakpoint
CREATE TABLE "proposal_sites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"proposal_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"place" text NOT NULL,
	"plots" integer NOT NULL,
	"continuous_plots" integer NOT NULL,
	"spot_people" integer NOT NULL,
	"mains_nearby" boolean NOT NULL,
	"internet" text NOT NULL,
	"mobile" text NOT NULL,
	"exposed" boolean NOT NULL,
	"shaded" boolean NOT NULL,
	"location_id" uuid,
	CONSTRAINT "proposal_site_key_unique" UNIQUE("proposal_id","key"),
	CONSTRAINT "proposal_site_id_proposal_unique" UNIQUE("id","proposal_id"),
	CONSTRAINT "proposal_site_scale_check" CHECK ("proposal_sites"."plots" BETWEEN 1 AND 10000 AND "proposal_sites"."continuous_plots" BETWEEN 0 AND "proposal_sites"."plots" AND "proposal_sites"."spot_people" BETWEEN 0 AND 1000),
	CONSTRAINT "proposal_site_internet_check" CHECK ("proposal_sites"."internet" IN ('institute_wifi','other_wifi','none')),
	CONSTRAINT "proposal_site_mobile_check" CHECK ("proposal_sites"."mobile" IN ('good','patchy','none'))
);
--> statement-breakpoint
CREATE TABLE "proposals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text NOT NULL,
	"requester_user_id" text NOT NULL,
	"requester_person_id" uuid,
	"project_id" uuid,
	"title" text NOT NULL,
	"aim" text NOT NULL,
	"setting" text NOT NULL,
	"experiment_url" text DEFAULT '' NOT NULL,
	"collect_on" date NOT NULL,
	"return_by" date NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"measure" text NOT NULL,
	"other_measurement" text DEFAULT '' NOT NULL,
	"text" text DEFAULT '' NOT NULL,
	"suggestion_parameters" jsonb NOT NULL,
	"suggestion_notices" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"submitted_at" timestamp with time zone,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decision_reason" text,
	"cancel_reason" text,
	"closed_at" timestamp with time zone,
	"draft_reminder_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proposals_reference_unique" UNIQUE("reference"),
	CONSTRAINT "proposal_status_check" CHECK ("proposals"."status" IN ('draft','submitted','changes_requested','approved','declined','cancelled','closed')),
	CONSTRAINT "proposal_setting_check" CHECK ("proposals"."setting" IN ('lab','growth_chamber','greenhouse','field')),
	CONSTRAINT "proposal_measure_check" CHECK ("proposals"."measure" IN ('continuous','spot','both','other')),
	CONSTRAINT "proposal_dates_check" CHECK ("proposals"."return_by" >= "proposals"."collect_on"),
	CONSTRAINT "proposal_version_positive" CHECK ("proposals"."version" > 0)
);
--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "proposal_id" uuid;--> statement-breakpoint
ALTER TABLE "kit_parameters" ADD CONSTRAINT "kit_parameters_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kit_rules" ADD CONSTRAINT "kit_rules_asset_type_key_asset_types_key_fk" FOREIGN KEY ("asset_type_key") REFERENCES "public"."asset_types"("key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kit_rules" ADD CONSTRAINT "kit_rules_consumable_key_consumables_key_fk" FOREIGN KEY ("consumable_key") REFERENCES "public"."consumables"("key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kit_rules" ADD CONSTRAINT "kit_rules_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_lines" ADD CONSTRAINT "proposal_lines_proposal_id_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."proposals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_lines" ADD CONSTRAINT "proposal_lines_type_id_asset_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "public"."asset_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_lines" ADD CONSTRAINT "proposal_lines_consumable_key_consumables_key_fk" FOREIGN KEY ("consumable_key") REFERENCES "public"."consumables"("key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_lines" ADD CONSTRAINT "proposal_lines_request_id_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_lines" ADD CONSTRAINT "proposal_lines_handed_over_by_user_id_fk" FOREIGN KEY ("handed_over_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_lines" ADD CONSTRAINT "proposal_line_site_fk" FOREIGN KEY ("site_id","proposal_id") REFERENCES "public"."proposal_sites"("id","proposal_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_messages" ADD CONSTRAINT "proposal_messages_proposal_id_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."proposals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_messages" ADD CONSTRAINT "proposal_messages_author_user_id_user_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_sites" ADD CONSTRAINT "proposal_sites_proposal_id_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."proposals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_sites" ADD CONSTRAINT "proposal_sites_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_requester_user_id_user_id_fk" FOREIGN KEY ("requester_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_requester_person_id_people_id_fk" FOREIGN KEY ("requester_person_id") REFERENCES "public"."people"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_decided_by_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "proposal_line_asset_unique" ON "proposal_lines" USING btree ("proposal_id","site_id","type_id") WHERE "proposal_lines"."item_kind" = 'asset_type';--> statement-breakpoint
CREATE UNIQUE INDEX "proposal_line_consumable_unique" ON "proposal_lines" USING btree ("proposal_id","site_id","consumable_key") WHERE "proposal_lines"."item_kind" = 'consumable';--> statement-breakpoint
CREATE INDEX "proposal_message_created_idx" ON "proposal_messages" USING btree ("proposal_id","created_at");--> statement-breakpoint
CREATE INDEX "proposal_requester_updated_idx" ON "proposals" USING btree ("requester_user_id","updated_at");--> statement-breakpoint
CREATE INDEX "proposal_status_submitted_idx" ON "proposals" USING btree ("status","submitted_at");--> statement-breakpoint
ALTER TABLE "requests" ADD CONSTRAINT "requests_proposal_id_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."proposals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "request_proposal_idx" ON "requests" USING btree ("proposal_id");