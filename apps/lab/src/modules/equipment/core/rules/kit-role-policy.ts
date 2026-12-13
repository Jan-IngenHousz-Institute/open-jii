import type { KitCountRole, KitRule } from "../models/kit-rule.ts";

type MappedRule = Pick<KitRule, "key" | "countRole" | "itemKind" | "active"> & {
  assetTypeKey: string | null;
};
export const kitRoleLabels = {
  gateway: "Gateway",
  child: "Kit child",
  none: "None",
};
export function mappingKitRole(rule: { key: string; countRole: KitCountRole }) {
  if (rule.countRole === "ambyte") return "gateway" as const;
  if (
    ["ambit", "router"].includes(rule.countRole) ||
    ["rule_5", "rule_6", "rule_7", "rule_10", "rule_12", "rule_14"].includes(rule.key)
  )
    return "child" as const;
  return null;
}
export function assertKitRoleRequirements(
  rules: readonly MappedRule[],
  typeKey: string,
  role: keyof typeof kitRoleLabels,
) {
  for (const rule of rules) {
    if (!rule.active || rule.itemKind !== "asset_type" || rule.assetTypeKey !== typeKey) continue;
    const required = mappingKitRole(rule);
    if (required && required !== role)
      throw new Error(
        `Kit rule ${rule.key} requires ${kitRoleLabels[required]} for ${typeKey}. Remap or disable ${rule.key} first.`,
      );
  }
}
