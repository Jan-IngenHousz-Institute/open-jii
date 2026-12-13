ALTER TABLE "asset_types" ADD COLUMN "kit_role" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "asset_types" ADD CONSTRAINT "asset_type_kit_role_check" CHECK ("asset_types"."kit_role" IN ('gateway','child','none'));
--> statement-breakpoint
UPDATE asset_types AS type SET kit_role = CASE
 WHEN type.key = 'ambyte' OR EXISTS (SELECT 1 FROM kit_rules WHERE count_role='ambyte' AND asset_type_key=type.key) THEN 'gateway'
 WHEN type.key IN ('ambit','router_4g','wifi_access_point','solar_panel','battery_pack','weatherproof_enclosure') THEN 'child'
 ELSE 'none' END;
--> statement-breakpoint
INSERT INTO events(actor,kind,payload)
SELECT 'system:migration','type_kit_role_changed',jsonb_build_object('typeId',id,'before','none','after',kit_role,'reason','Initial physical kit role backfill')
FROM asset_types WHERE kit_role <> 'none';
