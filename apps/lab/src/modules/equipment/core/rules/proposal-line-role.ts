import type { KitRule } from "../models/kit-rule.ts";
export function proposalLineCountRole(
  line: { itemKind: string; itemKey: string; ruleKeys: string[] },
  rules: KitRule[],
) {
  const roles = new Set(
    rules
      .filter((rule) => line.ruleKeys.includes(rule.key) && rule.countRole !== "none")
      .map((rule) => rule.countRole),
  );
  if (line.itemKind === "asset_type" && line.itemKey === "ambit") roles.add("ambit");
  if (roles.has("ambit") && (roles.has("ambyte") || roles.has("router")))
    throw new Error(
      "Kit rules combine kit-only Ambits with requested roots in one item. Ask an administrator to map them to separate types.",
    );
  return roles.has("ambit")
    ? ("ambit" as const)
    : roles.has("ambyte")
      ? ("ambyte" as const)
      : roles.has("router")
        ? ("router" as const)
        : ("none" as const);
}
