ALTER TABLE "proposal_lines" ADD COLUMN "count_role" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "proposal_lines" ADD CONSTRAINT "proposal_line_count_role_check" CHECK ("proposal_lines"."count_role" IN ('ambit','ambyte','router','none'));
--> statement-breakpoint
UPDATE proposal_lines AS line
SET count_role = CASE
 WHEN EXISTS (SELECT 1 FROM asset_types WHERE id = line.type_id AND key = 'ambit') THEN 'ambit'
 WHEN line.rule_keys ? 'rule_1' OR line.rule_keys ? 'rule_14' THEN 'ambit'
 WHEN line.rule_keys ? 'rule_2' THEN 'ambyte'
 WHEN line.rule_keys ? 'rule_9' THEN 'router'
 ELSE COALESCE((SELECT rule.count_role FROM kit_rules AS rule
   WHERE line.rule_keys ? rule.key AND rule.count_role <> 'none'
   ORDER BY rule.sort_order, rule.key LIMIT 1), 'none')
END;
