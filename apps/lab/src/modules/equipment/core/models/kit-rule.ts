import { z } from "zod";

import { proposalSetting } from "./proposal.ts";
export const kitParametersSchema = z.object({
  ambitsPerAmbyte: z.number().int().min(1).max(100),
  batteryDays: z.number().int().min(1).max(365),
  spareAfterDays: z.number().int().min(1).max(3650),
  mainsDistanceMetres: z.number().int().min(1).max(1000),
  routerBatteryQuantity: z.number().int().min(0).max(10),
});
export const defaultKitParameters = kitParametersSchema.parse({
  ambitsPerAmbyte: 4,
  batteryDays: 7,
  spareAfterDays: 30,
  mainsDistanceMetres: 30,
  routerBatteryQuantity: 1,
});
export type KitParameters = z.infer<typeof kitParametersSchema>;
export const kitCondition = z.enum([
  "always",
  "continuous",
  "spot",
  "no_internet",
  "no_mains",
  "long_sunny",
  "long_shaded",
  "mobile_internet",
  "router_power",
  "offline",
  "exposed",
  "long_field",
  "other",
]);
export const kitCountRole = z.enum(["ambit", "ambyte", "router", "none"]);
export const kitBasis = z.enum([
  "per_site",
  "per_ambyte",
  "per_continuous_plot",
  "per_person",
  "ambyte_capacity",
  "router_battery",
]);
const itemKey = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/);
export const kitRuleSchema = z
  .object({
    key: itemKey,
    order: z.number().int().min(1).max(1000),
    settings: z
      .array(proposalSetting)
      .min(1)
      .max(4)
      .refine((value) => new Set(value).size === value.length),
    condition: kitCondition,
    countRole: kitCountRole,
    requiresContinuous: z.boolean(),
    itemKind: z.enum(["asset_type", "consumable", "notice", "flag"]),
    itemKey: itemKey.nullable(),
    basis: kitBasis,
    quantity: z.number().int().min(1).max(1000),
    reason: z.string().trim().min(1).max(2000),
    active: z.boolean(),
  })
  .refine(
    (rule) =>
      (rule.itemKind === "asset_type" || rule.itemKind === "consumable") ===
      (rule.itemKey !== null),
    "Choose an item for an asset or consumable rule only",
  )
  .refine(
    (rule) =>
      !(
        rule.countRole === "ambit" &&
        (["per_ambyte", "ambyte_capacity", "router_battery"].includes(rule.basis) ||
          rule.condition === "router_power")
      ),
    "An Ambit rule cannot depend on gateways or routers",
  )
  .refine(
    (rule) =>
      !(
        rule.countRole === "ambyte" &&
        (["per_ambyte", "router_battery"].includes(rule.basis) || rule.condition === "router_power")
      ),
    "An Ambyte rule cannot depend on gateways or routers",
  )
  .refine(
    (rule) =>
      !(
        rule.countRole === "router" &&
        (rule.basis === "router_battery" || rule.condition === "router_power")
      ),
    "A router rule cannot depend on router power",
  )
  .refine(
    (rule) => rule.countRole === "none" || rule.itemKind === "asset_type",
    "Only asset types can contribute instrument counts",
  );
export const kitRuleSetSchema = z
  .array(kitRuleSchema)
  .max(100)
  .superRefine((rules, ctx) => {
    const keys = new Set<string>();
    const roles = new Set<string>();
    for (const [index, row] of rules.entries()) {
      if (keys.has(row.key))
        ctx.addIssue({
          code: "custom",
          path: [index, "key"],
          message: "Kit rule keys must be unique",
        });
      keys.add(row.key);
      if (row.active && row.countRole !== "none") {
        if (roles.has(row.countRole))
          ctx.addIssue({
            code: "custom",
            path: [index, "countRole"],
            message: `Only one active rule can count ${row.countRole} items`,
          });
        roles.add(row.countRole);
      }
    }
  });
export type KitCountRole = z.infer<typeof kitCountRole>;
export type KitBasis = z.infer<typeof kitBasis>;
export type KitCondition = z.infer<typeof kitCondition>;
export type KitRule = z.infer<typeof kitRuleSchema>;
const all = proposalSetting.options;
const outdoor: KitRule["settings"] = ["greenhouse", "field"];
const rule = (
  order: number,
  settings: KitRule["settings"],
  condition: KitRule["condition"],
  itemKind: KitRule["itemKind"],
  itemKey: string | null,
  basis: KitRule["basis"],
  reason: string,
): KitRule =>
  kitRuleSchema.parse({
    key: `rule_${order}`,
    order,
    settings,
    condition,
    countRole: order === 1 ? "ambit" : order === 2 ? "ambyte" : order === 9 ? "router" : "none",
    requiresContinuous: order >= 5 && order <= 14,
    itemKind,
    itemKey,
    basis,
    quantity: 1,
    reason,
    active: true,
  });
export const defaultKitRules: KitRule[] = [
  rule(
    1,
    all,
    "continuous",
    "asset_type",
    "ambit",
    "per_continuous_plot",
    "One Ambit measures one continuously measured plot.",
  ),
  rule(
    2,
    all,
    "continuous",
    "asset_type",
    "ambyte",
    "ambyte_capacity",
    "One Ambyte carries up to {ambitsPerAmbyte} Ambits.",
  ),
  rule(
    3,
    all,
    "spot",
    "asset_type",
    "multispeq",
    "per_person",
    "Each person taking spot measurements needs their own handheld.",
  ),
  rule(
    4,
    ["lab", "growth_chamber"],
    "always",
    "notice",
    null,
    "per_site",
    "Mains power and the institute network are available. A chamber without internet needs an access point.",
  ),
  rule(
    5,
    ["growth_chamber"],
    "no_internet",
    "asset_type",
    "wifi_access_point",
    "per_site",
    "For continuous measurement, a Wi-Fi access point bridges the chamber's blocked signal.",
  ),
  rule(
    6,
    outdoor,
    "no_mains",
    "asset_type",
    "battery_pack",
    "per_ambyte",
    "For continuous measurement, each Ambyte needs power when mains is more than {mainsDistanceMetres} m away.",
  ),
  rule(
    7,
    outdoor,
    "long_sunny",
    "asset_type",
    "solar_panel",
    "per_ambyte",
    "For continuous measurement beyond {batteryDays} loan days, each Ambyte needs solar charging.",
  ),
  rule(
    8,
    outdoor,
    "long_shaded",
    "flag",
    null,
    "per_site",
    "For continuous measurement beyond {batteryDays} loan days in all-day shade, the team plans battery swaps with you.",
  ),
  rule(
    9,
    outdoor,
    "mobile_internet",
    "asset_type",
    "router_4g",
    "per_site",
    "For continuous measurement without Wi-Fi, a 4G router supplies the Ambyte's upload connection.",
  ),
  rule(
    10,
    outdoor,
    "router_power",
    "asset_type",
    "battery_pack",
    "router_battery",
    "For continuous measurement without mains, the router needs its own power.",
  ),
  rule(
    11,
    all,
    "offline",
    "flag",
    null,
    "per_site",
    "Continuous measurements cannot upload from this site. The team will discuss offline collection.",
  ),
  rule(
    12,
    ["field"],
    "exposed",
    "asset_type",
    "weatherproof_enclosure",
    "per_ambyte",
    "For continuous measurement in exposed plots, each Ambyte kit needs a weatherproof enclosure.",
  ),
  rule(
    13,
    ["field"],
    "always",
    "consumable",
    "mounting_pole_set",
    "per_ambyte",
    "For continuous measurement in the field, a pole and stake set keeps each kit upright and off the ground.",
  ),
  rule(
    14,
    ["field"],
    "long_field",
    "asset_type",
    "ambit",
    "per_site",
    "For continuous measurement on field loans over {spareAfterDays} days, one spare Ambit avoids a second trip.",
  ),
  rule(
    15,
    all,
    "other",
    "flag",
    null,
    "per_site",
    "The equipment team will read your additional measurement request.",
  ),
];
export interface KitSuggestion {
  siteKey: string;
  itemKind: "asset_type" | "consumable";
  itemKey: string;
  quantity: number;
  reasons: string[];
  ruleKeys: string[];
}
export interface KitNotice {
  siteKey: string;
  ruleKey: string;
  reason: string;
  team: boolean;
}
