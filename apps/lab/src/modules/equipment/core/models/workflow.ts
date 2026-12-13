import { z } from "zod";

import { typeFieldSchema, typeFieldValues } from "../rules/type-fields.ts";
export const statuses = [
  "available",
  "allocated",
  "deployed",
  "maintenance",
  "retired",
  "lost",
] as const;
const uuid = z.uuid();
const note = z.string().trim().max(10000).default("");
const optionalUuid = uuid.nullable().default(null);
const tags = z.array(z.string().trim().min(1)).min(1).max(1000);
const selection = {
  tags,
  includeChildren: z.boolean().default(true),
  excludeTags: z.array(z.string()).default([]),
};
export const registerInput = z.object({
  typeKey: z.string().min(1),
  serialNumber: z.string().trim().min(1),
  fieldValues: typeFieldValues.default({}),
  source: z.enum(["standard", "calibration-rig"]).default("standard"),
  homeLocationId: optionalUuid,
  parentTag: z.string().default(""),
  parentSerial: z.string().default(""),
  hwRevision: note,
  fwVersion: note,
  notes: note,
  supplier: note,
  purchaseDate: z.iso.date().nullable().default(null),
});
export const workflowSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("updateFields"),
    tag: z.string().min(1),
    fieldValues: typeFieldValues,
  }),
  z.object({
    action: z.literal("register"),
    assets: z.array(registerInput).min(1).max(1000),
  }),
  z.object({
    action: z.literal("registerKit"),
    ambyte: registerInput.omit({ typeKey: true, parentTag: true }),
    ambitSerials: z.array(z.string().trim().min(1)).min(1).max(100),
  }),
  z.object({
    action: z.literal("allocate"),
    panelChecks: z
      .array(
        z.object({
          tag: z.string().trim().min(1),
          polarity: z.enum(["correct", "reversed"]),
        }),
      )
      .max(1000)
      .default([]),
    requestId: optionalUuid,
    reservationId: optionalUuid,
    ...selection,
    personId: uuid,
    projectId: optionalUuid,
    locationId: uuid,
    expectedEndAt: z.iso.datetime({ offset: true }).nullable().default(null),
    purpose: note,
    notes: note,
  }),
  z.object({
    action: z.literal("return"),
    ...selection,
    locationId: optionalUuid,
    condition: z.enum(["good", "maintenance", "damaged"]).default("good"),
    notes: note,
    errorMessage: note,
  }),
  z.object({ action: z.literal("move"), tags, locationId: uuid, notes: note }),
  z.object({
    action: z.literal("reportError"),
    tag: z.string().min(1),
    code: z.string().trim().min(1),
    message: z.string().trim().min(1),
    severity: z.enum(["info", "warning", "fault"]),
  }),
  z.object({
    action: z.literal("resolveError"),
    errorId: uuid,
    resolution: z.string().trim().min(1),
  }),
  z.object({
    action: z.literal("attach"),
    tag: z.string().min(1),
    parentTag: z.string().min(1),
  }),
  z.object({ action: z.literal("detach"), tag: z.string().min(1) }),
  z.object({
    action: z.literal("maintenance"),
    tag: z.string().min(1),
    mode: z.enum(["in", "out"]),
    reason: z.string().trim().min(1),
  }),
  z.object({
    action: z.literal("retire"),
    tag: z.string().min(1),
    reason: z.string().trim().min(1),
  }),
  z.object({
    action: z.literal("lost"),
    tag: z.string().min(1),
    reason: z.string().trim().min(1),
  }),
  z.object({
    action: z.literal("found"),
    tag: z.string().min(1),
    reason: z.string().trim().min(1),
  }),
  z.object({
    action: z.literal("note"),
    tag: z.string().min(1),
    notes: z.string().trim().min(1),
  }),
  z.object({
    action: z.literal("createLocation"),
    name: z.string().trim().min(1),
    address: z.string().trim().min(1),
    kind: z.enum(["institute", "storage", "field_site", "external_org"]),
  }),
  z.object({
    action: z.literal("createPerson"),
    name: z.string().trim().min(1),
    email: z.email().nullable().default(null),
  }),
  z.object({
    action: z.literal("createProject"),
    name: z.string().trim().min(1),
    piPersonId: optionalUuid,
    startsOn: z.iso.date().nullable().default(null),
    endsOn: z.iso.date().nullable().default(null),
    notes: note,
  }),
  z.object({
    action: z.literal("setTypeKitRole"),
    typeId: uuid,
    kitRole: z.enum(["gateway", "child", "none"]),
    reason: z.string().trim().min(1).max(2000),
  }),
  z.object({
    action: z.literal("createType"),
    key: z.string().regex(/^[a-z][a-z0-9_-]*$/),
    name: z.string().trim().min(1),
    labelPrefix: z.string().regex(/^[A-Z]{2,8}$/),
    activityWindowHours: z.number().int().positive().nullable().default(null),
    fieldSchema: typeFieldSchema.default({}),
  }),
]);
export type Workflow = z.infer<typeof workflowSchema>;
export type WorkflowInput = z.input<typeof workflowSchema>;
export type RegisterInput = z.infer<typeof registerInput>;
export const assetFilters = z.object({
  q: z.string().catch(""),
  type: z.string().catch(""),
  status: z.enum([...statuses, ""]).catch(""),
  holder: z.string().catch(""),
  project: z.string().catch(""),
  location: z.string().catch(""),
  attention: z.boolean().catch(false),
});
export type AssetFilters = z.infer<typeof assetFilters>;
export function filterUnits<
  T extends {
    assetTag: string;
    serialNumber: string;
    typeKey: string;
    status: string;
    allocation: { personId: string; projectId: string | null } | null;
    currentLocationId: string;
    attention: string[];
  },
>(units: T[], filters: AssetFilters, includeSearch = true) {
  return units.filter(
    (unit) =>
      (!includeSearch ||
        !filters.q ||
        `${unit.assetTag} ${unit.serialNumber}`.toLowerCase().includes(filters.q.toLowerCase())) &&
      (!filters.type || unit.typeKey === filters.type) &&
      (!filters.status || unit.status === filters.status) &&
      (!filters.holder || unit.allocation?.personId === filters.holder) &&
      (!filters.project || unit.allocation?.projectId === filters.project) &&
      (!filters.location || unit.currentLocationId === filters.location) &&
      (!filters.attention || unit.attention.length > 0),
  );
}
export interface WorkflowRun {
  affected: string[];
  warnings?: string[];
  now: Date;
  fulfilledRequest?: { id: string; quantity: number };
}
