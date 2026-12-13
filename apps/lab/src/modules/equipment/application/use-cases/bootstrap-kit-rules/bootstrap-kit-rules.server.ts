import { domainTransaction } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { defaultKitParameters, defaultKitRules } from "../../../core/models/kit-rule.ts";
import { referenceTypePreflight } from "../../../infrastructure/repositories/reference-types.repository.server.ts";
import { readKitMappingNotices } from "../read-kit-mapping-notices/read-kit-mapping-notices.server.ts";
export async function bootstrapKitRules(db: Database) {
  return domainTransaction(db, async (tx) => {
    const { conflicts, missing } = await referenceTypePreflight(tx);
    const unavailable = new Set([
      ...conflicts.map((row) => row.expectedKey),
      ...missing.map((row) => row.key),
    ]);
    await tx
      .insert(s.proposalCounters)
      .values({ key: "proposal", nextValue: 1 })
      .onConflictDoNothing();
    await tx
      .insert(s.consumables)
      .values([
        { key: "mounting_pole_set", name: "Mounting pole and stake set" },
        { key: "cable_set", name: "Cable set" },
        { key: "zip_ties", name: "Zip ties, bag" },
        { key: "desiccant", name: "Desiccant, pack" },
      ])
      .onConflictDoNothing();
    const labels = {
      ambitsPerAmbyte: "Ambits per Ambyte",
      batteryDays: "Days a battery pack lasts",
      spareAfterDays: "Field loan days before a spare Ambit",
      mainsDistanceMetres: "Mains counts as nearby within (m)",
      routerBatteryQuantity: "Extra battery packs per router",
    };
    for (const [key, value] of Object.entries(defaultKitParameters)) {
      const name = key as keyof typeof defaultKitParameters;
      const inserted = await tx
        .insert(s.kitParameters)
        .values({ key: name, value, label: labels[name] })
        .onConflictDoNothing()
        .returning();
      if (inserted.length)
        await tx.insert(s.events).values({
          actor: "system:bootstrap",
          kind: "kit_parameter_changed",
          payload: { key, before: null, after: value },
        });
    }
    for (const rule of defaultKitRules) {
      const { itemKey, ...rest } = rule;
      const unmapped = rule.itemKind === "asset_type" && !!itemKey && unavailable.has(itemKey);
      const mappingIssue = unmapped
        ? (conflicts.find((row) => row.expectedKey === itemKey)?.notice ??
          `The ${itemKey} type is unavailable. This kit rule is inactive until an administrator maps it to a type.`)
        : null;
      const inserted = await tx
        .insert(s.kitRules)
        .values({
          ...rest,
          assetTypeKey: rule.itemKind === "asset_type" && !unmapped ? itemKey : null,
          active: unmapped ? false : rule.active,
          unmappedTypeKey: unmapped ? itemKey : null,
          mappingIssue,
          consumableKey: rule.itemKind === "consumable" ? itemKey : null,
        })
        .onConflictDoNothing({ target: s.kitRules.key })
        .returning();
      if (inserted.length)
        await tx.insert(s.events).values({
          actor: "system:bootstrap",
          kind: unmapped ? "kit_rule_unmapped" : "kit_rule_changed",
          payload: {
            ruleKey: rule.key,
            before: null,
            after: {
              ...rule,
              itemKey: unmapped ? null : itemKey,
              unmappedTypeKey: unmapped ? itemKey : null,
              active: !unmapped && rule.active,
            },
            mappingIssue,
          },
        });
    }
    return readKitMappingNotices(tx);
  });
}
