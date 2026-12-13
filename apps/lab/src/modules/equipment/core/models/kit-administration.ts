import { z } from "zod";

import { kitBasis, kitCondition, kitParametersSchema } from "./kit-rule.ts";
import { proposalSetting } from "./proposal.ts";

const key = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/);
const base = {
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  changeReason: z.string().trim().max(2000).default(""),
};
export const kitAdministrationInput = z.discriminatedUnion("action", [
  z
    .object({
      ...base,
      action: z.literal("parameters"),
      values: kitParametersSchema,
    })
    .strict(),
  z
    .object({
      ...base,
      action: z.literal("consumable"),
      create: z.boolean(),
      key,
      name: z.string().trim().min(1).max(200),
      active: z.boolean(),
    })
    .strict(),
  z
    .object({
      ...base,
      action: z.literal("rule"),
      create: z.boolean(),
      key,
      order: z.number().int().min(1).max(1000),
      settings: z
        .array(proposalSetting)
        .min(1)
        .max(4)
        .refine((value) => new Set(value).size === value.length),
      condition: kitCondition,
      requiresContinuous: z.boolean(),
      itemKind: z.enum(["asset_type", "consumable", "notice", "flag"]),
      itemKey: key.nullable(),
      basis: kitBasis,
      quantity: z.number().int().min(1).max(1000),
      reason: z.string().trim().min(1).max(2000),
      active: z.boolean(),
      mappingConfirmed: z.boolean().default(false),
    })
    .strict(),
]);
export type KitAdministrationInput = z.input<typeof kitAdministrationInput>;
export const kitConditionLabels = {
  always: "Always",
  continuous: "Continuous measurement",
  spot: "Spot measurement",
  no_internet: "No internet",
  no_mains: "No nearby mains",
  long_sunny: "No mains, longer than battery days, not shaded",
  long_shaded: "No mains, longer than battery days, shaded all day",
  mobile_internet: "No Wi-Fi, mobile coverage available",
  router_power: "Router needed and no nearby mains",
  offline: "No Wi-Fi or mobile coverage",
  exposed: "Exposed to rain and sun",
  long_field: "Longer than spare days",
  other: "Other measurement described",
};
export const kitBasisLabels = {
  per_site: "Per site",
  per_ambyte: "Per Ambyte",
  per_continuous_plot: "Per continuously measured plot",
  per_person: "Per person, at least one",
  ambyte_capacity: "Per Ambits-per-Ambyte, rounded up",
  router_battery: "Per router, using extra battery parameter",
};
export const parameterLabels = {
  ambitsPerAmbyte: "Ambits per Ambyte",
  batteryDays: "Days a battery pack lasts",
  spareAfterDays: "Field loan days before a spare Ambit",
  mainsDistanceMetres: "Mains counts as nearby within (m)",
  routerBatteryQuantity: "Extra battery packs per router",
};
export const parameterBounds = {
  ambitsPerAmbyte: [1, 100],
  batteryDays: [1, 365],
  spareAfterDays: [1, 3650],
  mainsDistanceMetres: [1, 1000],
  routerBatteryQuantity: [0, 10],
} as const;
export type KitAdministrationData = z.output<typeof kitAdministrationInput>;
