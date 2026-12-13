import type { assetTypes } from "../../../../db/schema.ts";
export const referenceInstrumentTypes: (typeof assetTypes.$inferInsert)[] = [
  {
    key: "ambit",
    kitRole: "child",
    name: "Ambit",
    labelPrefix: "AMB",
    activityWindowHours: 48,
  },
  {
    key: "ambyte",
    kitRole: "gateway",
    name: "Ambyte",
    labelPrefix: "AMY",
    activityWindowHours: 48,
  },
  {
    key: "multispeq",
    name: "MultispeQ",
    labelPrefix: "MSQ",
    activityWindowHours: null,
  },
  {
    key: "router_4g",
    kitRole: "child",
    name: "4G router",
    labelPrefix: "RTR",
    fieldSchema: {
      imei: { type: "text", required: false },
      network: { type: "text", required: false },
      sim_iccid: { type: "text", required: false },
    },
  },
  {
    key: "wifi_access_point",
    kitRole: "child",
    name: "Wi-Fi access point",
    labelPrefix: "WAP",
    fieldSchema: { model: { type: "text", required: false } },
  },
  {
    key: "solar_panel",
    kitRole: "child",
    name: "Solar panel with charge controller",
    labelPrefix: "SOL",
    fieldSchema: {
      watt_peak: { type: "number", min: 0, required: false },
    },
  },
  {
    key: "battery_pack",
    kitRole: "child",
    name: "Battery pack",
    labelPrefix: "BAT",
    fieldSchema: {
      capacity_wh: { type: "number", min: 0, required: false },
      chemistry: { type: "text", required: false },
    },
  },
  {
    key: "weatherproof_enclosure",
    kitRole: "child",
    name: "Weatherproof enclosure",
    labelPrefix: "ENC",
    fieldSchema: { size: { type: "text", required: false } },
  },
];
export interface ReferenceTypeConflict {
  expectedKey: string;
  expectedPrefix: string;
  existingTypes: {
    id: string;
    key: string;
    name: string;
    labelPrefix: string;
  }[];
  notice: string;
}
