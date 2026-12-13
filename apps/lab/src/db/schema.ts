export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import type {
  KitBasis,
  KitCondition,
  KitCountRole,
  KitNotice,
  KitParameters,
  KitRule,
} from "../modules/equipment/core/models/kit-rule.ts";
import type {
  ProposalDraftState,
  ProposalMeasure,
  ProposalSetting,
  ProposalStatus,
} from "../modules/equipment/core/models/proposal.ts";
import type { FieldValues, TypeFields } from "../modules/equipment/core/rules/type-fields.ts";
import type { TelemetryHealth } from "../modules/telemetry/core/models/telemetry.ts";

const id = () => uuid("id").defaultRandom().primaryKey();
const ts = (name: string) => timestamp(name, { withTimezone: true });
export const assetStatus = pgEnum("asset_status", [
  "available",
  "allocated",
  "deployed",
  "maintenance",
  "retired",
  "lost",
]);
export const allocationStatus = pgEnum("allocation_status", [
  "planned",
  "active",
  "ended",
  "cancelled",
]);
export const requestStatus = pgEnum("request_status", [
  "requested",
  "approved",
  "declined",
  "fulfilled",
  "cancelled",
]);
export const locationKind = pgEnum("location_kind", [
  "institute",
  "storage",
  "field_site",
  "external_org",
]);
export const severity = pgEnum("error_severity", ["info", "warning", "fault"]);
export const errorSource = pgEnum("error_source", ["manual", "openjii"]);

export const user = pgTable(
  "user",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    email: text("email").notNull().unique(),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    role: text("role").default("user"),
    banned: boolean("banned").default(false),
    banReason: text("ban_reason"),
    banExpires: ts("ban_expires"),
    registered: boolean("registered"),
    openjiiUserId: text("openjii_user_id"),
    admittedOrgId: text("admitted_org_id"),
    accessStatus: text("access_status").notNull().default("pending"),
    accessBackfillPending: boolean("access_backfill_pending").notNull().default(false),
  },
  (t) => [
    check(
      "user_access_status_check",
      sql`${t.accessStatus} IN ('pending', 'approved', 'rejected', 'revoked')`,
    ),
  ],
);
// One submission per identity. Rejected and revoked accounts need an administrator's decision.
export const accessRequests = pgTable("access_requests", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  organisation: text("organisation").notNull(),
  reason: text("reason").notNull(),
  submittedAt: ts("submitted_at").notNull().defaultNow(),
  decidedAt: ts("decided_at"),
  decisionReason: text("decision_reason"),
});
export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    expiresAt: ts("expires_at").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    impersonatedBy: text("impersonated_by"),
    openjiiCheckedAt: ts("openjii_checked_at"),
    authAccountId: text("auth_account_id").references(() => account.id, {
      onDelete: "cascade",
    }),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (t) => [index("session_user_idx").on(t.userId)],
);
export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: ts("access_token_expires_at"),
    refreshTokenExpiresAt: ts("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("account_provider_subject_unique").on(t.providerId, t.accountId),
    index("account_user_idx").on(t.userId),
  ],
);
// Shared, atomic Better Auth custom storage. Keys are hashed; no raw IP is retained here.
export const authRateLimits = pgTable(
  "auth_rate_limits",
  {
    key: text("key").primaryKey(),
    count: integer("count").notNull(),
    expiresAt: ts("expires_at").notNull(),
  },
  (t) => [index("auth_rate_limits_expiry_idx").on(t.expiresAt)],
);
// Only this reviewed connection permits a two-provider identity set. A random
// second account row still fails closed. Removing GitHub retains connection provenance.
// Pseudonymous abuse-prevention identifiers: public GitHub subjects are enumerable,
// so deterministic fingerprints remain personal data, not anonymous hashes.
// No Lab account mapping, profile or provider credential is retained here.
export const retiredSignInIdentities = pgTable("retired_sign_in_identities", {
  fingerprint: text("fingerprint").primaryKey(),
  providerId: text("provider_id").notNull(),
  retiredAt: ts("retired_at").notNull().defaultNow(),
});
export const accountConnections = pgTable("account_connections", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  githubAccountId: text("github_account_id")
    .unique()
    .references(() => account.id, { onDelete: "set null" }),
  openjiiAccountId: text("openjii_account_id")
    .notNull()
    .unique()
    .references(() => account.id, { onDelete: "cascade" }),
  createdAt: ts("created_at").notNull().defaultNow(),
});
export const accountConnectionChallenges = pgTable(
  "account_connection_challenges",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    sessionId: text("session_id")
      .notNull()
      .unique()
      .references(() => session.id, { onDelete: "cascade" }),
    subject: text("subject").notNull(),
    expiresAt: ts("expires_at").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (table) => [index("account_connection_challenges_expiry_idx").on(table.expiresAt)],
);
export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: ts("expires_at").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});
export const assetTypes = pgTable(
  "asset_types",
  {
    id: id(),
    key: text("key").notNull().unique(),
    name: text("name").notNull(),
    kitRole: text("kit_role").$type<"gateway" | "child" | "none">().notNull().default("none"),
    labelPrefix: text("label_prefix").notNull().unique(),
    fieldSchema: jsonb("field_schema").$type<TypeFields>().notNull().default({}),
    activityWindowHours: integer("activity_window_hours"),
    nextTag: integer("next_tag").notNull().default(1),
  },
  (t) => [check("asset_type_kit_role_check", sql`${t.kitRole} IN ('gateway','child','none')`)],
);
export const locations = pgTable("locations", {
  id: id(),
  name: text("name").notNull(),
  address: text("address").notNull(),
  kind: locationKind("kind").notNull(),
});
export const people = pgTable("people", {
  id: id(),
  deactivatedAt: ts("deactivated_at"),
  name: text("name").notNull(),
  email: text("email").unique(),
  openjiiUserId: text("openjii_user_id").unique(),
  userId: text("user_id")
    .unique()
    .references(() => user.id),
});
export const projects = pgTable("projects", {
  id: id(),
  name: text("name").notNull(),
  piPersonId: uuid("pi_person_id").references(() => people.id),
  startsOn: date("starts_on"),
  endsOn: date("ends_on"),
  notes: text("notes"),
});
export const assets = pgTable(
  "assets",
  {
    id: id(),
    assetTag: text("asset_tag").notNull().unique(),
    typeId: uuid("type_id")
      .notNull()
      .references(() => assetTypes.id),
    serialNumber: text("serial_number").notNull(),
    fieldValues: jsonb("field_values").$type<FieldValues>().notNull().default({}),
    externalIds: jsonb("external_ids").$type<Record<string, string>>().notNull().default({}),
    hwRevision: text("hw_revision"),
    fwVersion: text("fw_version"),
    fwObservedAt: ts("fw_observed_at"),
    telemetryHealth: jsonb("telemetry_health").$type<TelemetryHealth>().notNull().default({}),
    healthSignalTimes: jsonb("health_signal_times")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    qualityObservedAt: ts("quality_observed_at"),
    attachmentsObservedAt: ts("attachments_observed_at"),
    observedAttachedSerials: jsonb("observed_attached_serials")
      .$type<string[]>()
      .notNull()
      .default([]),
    parentAssetId: uuid("parent_asset_id").references((): AnyPgColumn => assets.id),
    status: assetStatus("status").notNull().default("available"),
    previousStatus: assetStatus("previous_status"),
    statusBeforeLost: assetStatus("status_before_lost"),
    homeLocationId: uuid("home_location_id").references(() => locations.id),
    lastSeenAt: ts("last_seen_at"),
    lastSeenBy: text("last_seen_by"),
    lastSeenLat: doublePrecision("last_seen_lat"),
    lastSeenLon: doublePrecision("last_seen_lon"),
    observedParentSerial: text("observed_parent_serial"),
    parentObservedAt: ts("parent_observed_at"),
    purchaseDate: date("purchase_date"),
    supplier: text("supplier"),
    notes: text("notes"),
    retiredAt: ts("retired_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("assets_type_serial_unique").on(t.typeId, t.serialNumber),
    check("asset_field_values_object", sql`jsonb_typeof(${t.fieldValues}) = 'object'`),
    check("asset_not_own_parent", sql`${t.parentAssetId} IS DISTINCT FROM ${t.id}`),
  ],
);
export const proposalCounters = pgTable(
  "proposal_counters",
  {
    key: text("key").primaryKey(),
    nextValue: integer("next_value").notNull().default(1),
  },
  (t) => [check("proposal_counter_positive", sql`${t.nextValue} > 0`)],
);
export const proposals = pgTable(
  "proposals",
  {
    id: id(),
    reference: text("reference").notNull().unique(),
    requesterUserId: text("requester_user_id")
      .notNull()
      .references(() => user.id),
    requesterPersonId: uuid("requester_person_id").references(() => people.id),
    projectId: uuid("project_id").references(() => projects.id),
    title: text("title").notNull(),
    aim: text("aim").notNull(),
    setting: text("setting").$type<ProposalSetting>().notNull(),
    experimentUrl: text("experiment_url").notNull().default(""),
    collectOn: date("collect_on"),
    returnBy: date("return_by"),
    status: text("status").$type<ProposalStatus>().notNull().default("draft"),
    measure: text("measure").$type<ProposalMeasure>().notNull(),
    otherMeasurement: text("other_measurement").notNull().default(""),
    text: text("text").notNull().default(""),
    draftState: jsonb("draft_state").$type<ProposalDraftState>(),
    suggestionParameters: jsonb("suggestion_parameters").$type<KitParameters>().notNull(),
    suggestionNotices: jsonb("suggestion_notices").$type<KitNotice[]>().notNull().default([]),
    version: integer("version").notNull().default(1),
    submittedAt: ts("submitted_at"),
    decidedBy: text("decided_by").references(() => user.id),
    decidedAt: ts("decided_at"),
    decisionReason: text("decision_reason"),
    cancelReason: text("cancel_reason"),
    closedAt: ts("closed_at"),
    draftReminderAt: ts("draft_reminder_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("proposal_requester_updated_idx").on(t.requesterUserId, t.updatedAt),
    index("proposal_status_submitted_idx").on(t.status, t.submittedAt),
    check(
      "proposal_status_check",
      sql`${t.status} IN ('draft','submitted','changes_requested','approved','declined','cancelled','closed')`,
    ),
    check(
      "proposal_setting_check",
      sql`${t.setting} IN ('lab','growth_chamber','greenhouse','field')`,
    ),
    check("proposal_measure_check", sql`${t.measure} IN ('continuous','spot','both','other')`),
    check("proposal_dates_check", sql`${t.returnBy} >= ${t.collectOn}`),
    check(
      "proposal_submitted_dates_check",
      sql`${t.status} IN ('draft','cancelled') OR (${t.collectOn} IS NOT NULL AND ${t.returnBy} IS NOT NULL)`,
    ),
    check("proposal_version_positive", sql`${t.version} > 0`),
  ],
);
export const proposalSites = pgTable(
  "proposal_sites",
  {
    id: id(),
    proposalId: uuid("proposal_id")
      .notNull()
      .references(() => proposals.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    name: text("name").notNull(),
    place: text("place").notNull(),
    plots: integer("plots").notNull(),
    continuousPlots: integer("continuous_plots").notNull(),
    spotPeople: integer("spot_people").notNull(),
    mainsNearby: boolean("mains_nearby").notNull(),
    internet: text("internet").$type<"institute_wifi" | "other_wifi" | "none">().notNull(),
    mobile: text("mobile").$type<"good" | "patchy" | "none">().notNull(),
    exposed: boolean("exposed").notNull(),
    shaded: boolean("shaded").notNull(),
    locationId: uuid("location_id").references(() => locations.id),
  },
  (t) => [
    unique("proposal_site_key_unique").on(t.proposalId, t.key),
    unique("proposal_site_id_proposal_unique").on(t.id, t.proposalId),
    check(
      "proposal_site_scale_check",
      sql`${t.plots} BETWEEN 1 AND 10000 AND ${t.continuousPlots} BETWEEN 0 AND ${t.plots} AND ${t.spotPeople} BETWEEN 0 AND 1000`,
    ),
    check(
      "proposal_site_internet_check",
      sql`${t.internet} IN ('institute_wifi','other_wifi','none')`,
    ),
    check("proposal_site_mobile_check", sql`${t.mobile} IN ('good','patchy','none')`),
  ],
);
export const consumables = pgTable("consumables", {
  key: text("key").primaryKey(),
  name: text("name").notNull(),
  active: boolean("active").notNull().default(true),
});
export const kitParameters = pgTable(
  "kit_parameters",
  {
    key: text("key").$type<keyof KitParameters>().primaryKey(),
    value: integer("value").notNull(),
    label: text("label").notNull(),
    updatedBy: text("updated_by").references(() => user.id),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [check("kit_parameter_nonnegative", sql`${t.value} >= 0`)],
);
export const kitRules = pgTable(
  "kit_rules",
  {
    key: text("key").primaryKey(),
    order: integer("sort_order").notNull(),
    settings: jsonb("settings").$type<ProposalSetting[]>().notNull(),
    condition: text("condition").$type<KitCondition>().notNull(),
    countRole: text("count_role").$type<KitCountRole>().notNull().default("none"),
    requiresContinuous: boolean("requires_continuous").notNull(),
    itemKind: text("item_kind").$type<KitRule["itemKind"]>().notNull(),
    assetTypeKey: text("asset_type_key").references(() => assetTypes.key),
    unmappedTypeKey: text("unmapped_type_key"),
    mappingIssue: text("mapping_issue"),
    consumableKey: text("consumable_key").references(() => consumables.key),
    basis: text("basis").$type<KitBasis>().notNull(),
    quantity: integer("quantity").notNull(),
    reason: text("reason").notNull(),
    active: boolean("active").notNull().default(true),
    updatedBy: text("updated_by").references(() => user.id),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check(
      "kit_rule_item_check",
      sql`(${t.itemKind} = 'asset_type' AND ${t.consumableKey} IS NULL AND ((${t.assetTypeKey} IS NOT NULL AND ${t.unmappedTypeKey} IS NULL AND ${t.mappingIssue} IS NULL) OR (${t.assetTypeKey} IS NULL AND ${t.unmappedTypeKey} IS NOT NULL AND ${t.mappingIssue} IS NOT NULL AND NOT ${t.active}))) OR (${t.itemKind} = 'consumable' AND ${t.consumableKey} IS NOT NULL AND ${t.assetTypeKey} IS NULL AND ${t.unmappedTypeKey} IS NULL AND ${t.mappingIssue} IS NULL) OR (${t.itemKind} IN ('flag','notice') AND ${t.assetTypeKey} IS NULL AND ${t.consumableKey} IS NULL AND ${t.unmappedTypeKey} IS NULL AND ${t.mappingIssue} IS NULL)`,
    ),
    uniqueIndex("kit_rule_count_role_unique")
      .on(t.countRole)
      .where(sql`${t.active} AND ${t.countRole} <> 'none'`),
    check(
      "kit_rule_count_role_check",
      sql`${t.countRole} IN ('ambit','ambyte','router','none') AND (${t.countRole} = 'none' OR ${t.itemKind} = 'asset_type')`,
    ),
    check("kit_rule_quantity_check", sql`${t.quantity} BETWEEN 1 AND 1000`),
    check("kit_rule_settings_array", sql`jsonb_typeof(${t.settings}) = 'array'`),
  ],
);
export const requests = pgTable(
  "requests",
  {
    id: id(),
    proposalId: uuid("proposal_id").references(() => proposals.id),
    requesterPersonId: uuid("requester_person_id")
      .notNull()
      .references(() => people.id),
    projectId: uuid("project_id").references(() => projects.id),
    typeId: uuid("type_id")
      .notNull()
      .references(() => assetTypes.id),
    quantity: integer("quantity").notNull(),
    locationId: uuid("location_id")
      .notNull()
      .references(() => locations.id),
    startsAt: ts("starts_at").notNull(),
    endsAt: ts("ends_at").notNull(),
    status: requestStatus("status").notNull().default("requested"),
    decidedBy: text("decided_by").references(() => user.id),
    decidedAt: ts("decided_at"),
    notes: text("notes"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("request_proposal_idx").on(t.proposalId),
    check("request_positive_quantity", sql`${t.quantity} > 0`),
    check("request_valid_window", sql`${t.endsAt} > ${t.startsAt}`),
  ],
);
export const proposalLines = pgTable(
  "proposal_lines",
  {
    id: id(),
    proposalId: uuid("proposal_id")
      .notNull()
      .references(() => proposals.id, { onDelete: "cascade" }),
    siteId: uuid("site_id").notNull(),
    itemKind: text("item_kind").$type<"asset_type" | "consumable">().notNull(),
    typeId: uuid("type_id").references(() => assetTypes.id),
    consumableKey: text("consumable_key").references(() => consumables.key),
    itemName: text("item_name").notNull(),
    adminAdded: boolean("admin_added").notNull().default(false),
    countRole: text("count_role").$type<KitCountRole>().notNull().default("none"),
    suggestedQuantity: integer("suggested_quantity").notNull(),
    requestedQuantity: integer("requested_quantity").notNull(),
    researcherReason: text("researcher_reason").notNull().default(""),
    ruleReasons: jsonb("rule_reasons").$type<string[]>().notNull().default([]),
    ruleKeys: jsonb("rule_keys").$type<string[]>().notNull().default([]),
    approvedQuantity: integer("approved_quantity"),
    teamNote: text("team_note").notNull().default(""),
    requestId: uuid("request_id")
      .unique()
      .references(() => requests.id),
    handedOverAt: ts("handed_over_at"),
    handedOverBy: text("handed_over_by").references(() => user.id),
  },
  (t) => [
    foreignKey({
      columns: [t.siteId, t.proposalId],
      foreignColumns: [proposalSites.id, proposalSites.proposalId],
      name: "proposal_line_site_fk",
    }).onDelete("cascade"),
    uniqueIndex("proposal_line_asset_unique")
      .on(t.proposalId, t.siteId, t.typeId)
      .where(sql`${t.itemKind} = 'asset_type' AND NOT ${t.adminAdded}`),
    uniqueIndex("proposal_line_consumable_unique")
      .on(t.proposalId, t.siteId, t.consumableKey)
      .where(sql`${t.itemKind} = 'consumable' AND NOT ${t.adminAdded}`),
    check(
      "proposal_line_count_role_check",
      sql`${t.countRole} IN ('ambit','ambyte','router','none')`,
    ),
    check(
      "proposal_line_item_check",
      sql`(${t.itemKind} = 'asset_type' AND ${t.typeId} IS NOT NULL AND ${t.consumableKey} IS NULL) OR (${t.itemKind} = 'consumable' AND ${t.consumableKey} IS NOT NULL AND ${t.typeId} IS NULL AND ${t.requestId} IS NULL)`,
    ),
    check(
      "proposal_line_quantity_check",
      sql`${t.suggestedQuantity} BETWEEN 0 AND 10000 AND ${t.requestedQuantity} BETWEEN 0 AND 10000 AND (${t.approvedQuantity} IS NULL OR ${t.approvedQuantity} BETWEEN 0 AND 10000)`,
    ),
    check(
      "proposal_line_override_reason",
      sql`${t.adminAdded} OR ${t.requestedQuantity} = ${t.suggestedQuantity} OR length(trim(${t.researcherReason})) > 0`,
    ),
    check(
      "proposal_line_decision_note",
      sql`${t.approvedQuantity} IS NULL OR ${t.approvedQuantity} = ${t.requestedQuantity} OR length(trim(${t.teamNote})) > 0`,
    ),
  ],
);
export const proposalMessages = pgTable(
  "proposal_messages",
  {
    id: id(),
    proposalId: uuid("proposal_id")
      .notNull()
      .references(() => proposals.id, { onDelete: "cascade" }),
    authorUserId: text("author_user_id")
      .notNull()
      .references(() => user.id),
    body: text("body").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("proposal_message_created_idx").on(t.proposalId, t.createdAt),
    check("proposal_message_body_check", sql`length(trim(${t.body})) BETWEEN 1 AND 10000`),
  ],
);
export const allocations = pgTable(
  "allocations",
  {
    id: id(),
    assetId: uuid("asset_id")
      .notNull()
      .references(() => assets.id),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id),
    projectId: uuid("project_id").references(() => projects.id),
    locationId: uuid("location_id")
      .notNull()
      .references(() => locations.id),
    startsAt: ts("starts_at").notNull(),
    expectedEndAt: ts("expected_end_at"),
    endedAt: ts("ended_at"),
    status: allocationStatus("status").notNull().default("active"),
    requestId: uuid("request_id").references(() => requests.id),
    purpose: text("purpose"),
    notes: text("notes"),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id),
  },
  (t) => [
    uniqueIndex("one_active_allocation_per_asset")
      .on(t.assetId)
      .where(sql`${t.status} = 'active'`),
    check(
      "allocation_valid_window",
      sql`${t.expectedEndAt} IS NULL OR ${t.expectedEndAt} > ${t.startsAt}`,
    ),
  ],
);
export const events = pgTable(
  "events",
  {
    id: id(),
    assetId: uuid("asset_id").references(() => assets.id),
    ts: ts("ts").notNull().defaultNow(),
    kind: text("kind").notNull(),
    actor: text("actor").notNull(),
    payload: jsonb("payload").$type<JsonObject>().notNull().default({}),
  },
  (t) => [index("events_asset_ts_idx").on(t.assetId, t.ts)],
);
export const errors = pgTable(
  "errors",
  {
    id: id(),
    assetId: uuid("asset_id")
      .notNull()
      .references(() => assets.id),
    openedAt: ts("opened_at").notNull().defaultNow(),
    openedBy: text("opened_by").notNull(),
    source: errorSource("source").notNull(),
    code: text("code").notNull(),
    message: text("message").notNull(),
    severity: severity("severity").notNull(),
    resolvedAt: ts("resolved_at"),
    resolvedBy: text("resolved_by"),
    resolution: text("resolution"),
  },
  (t) => [
    uniqueIndex("one_unresolved_openjii_error")
      .on(t.assetId, t.code)
      .where(sql`${t.resolvedAt} IS NULL AND ${t.source} = 'openjii'`),
  ],
);
export const telemetryDaily = pgTable(
  "telemetry_daily",
  {
    assetId: uuid("asset_id")
      .notNull()
      .references(() => assets.id),
    day: date("day").notNull(),
    samples: integer("samples").notNull(),
  },
  (t) => [primaryKey({ columns: [t.assetId, t.day] })],
);
export const unregisteredDevices = pgTable(
  "unregistered_devices",
  {
    id: id(),
    kind: text("kind").notNull(),
    canonicalId: text("canonical_id").notNull(),
    firstSeenAt: ts("first_seen_at").notNull(),
    lastSeenAt: ts("last_seen_at").notNull(),
    catalog: text("catalog").notNull(),
    experimentProvenance:
      jsonb("experiment_provenance").$type<
        import("../modules/equipment/core/rules/source-links.ts").DiscoveryExperimentProvenance
      >(),
    sampleName: text("sample_name"),
    dismissedAt: ts("dismissed_at"),
  },
  (t) => [uniqueIndex("unregistered_kind_id_unique").on(t.kind, t.canonicalId)],
);
export const syncRuns = pgTable("sync_runs", {
  id: id(),
  startedAt: ts("started_at").notNull().defaultNow(),
  finishedAt: ts("finished_at"),
  status: text("status").notNull(),
  stats: jsonb("stats").$type<Record<string, number>>().notNull().default({}),
  error: text("error"),
});

// Notification preferences are app-owned; Better Auth tables stay unchanged.
export const notificationPreferences = pgTable("notification_preferences", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  emailEnabled: boolean("email_enabled").notNull().default(true),
});
export const notificationSettings = pgTable("notification_settings", {
  channel: text("channel")
    .$type<import("../modules/notifications/core/models/notification.ts").Channel>()
    .primaryKey(),
  enabled: boolean("enabled").notNull().default(false),
  events: jsonb("events")
    .$type<import("../modules/notifications/core/models/notification.ts").NotificationEvent[]>()
    .notNull()
    .default([]),
  encryptedWebhook: text("encrypted_webhook"),
  webhookSuffix: text("webhook_suffix"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});
export const notificationOutbox = pgTable(
  "notification_outbox",
  {
    id: id(),
    eventId: uuid("event_id").references(() => events.id),
    channel: text("channel")
      .$type<import("../modules/notifications/core/models/notification.ts").Channel>()
      .notNull(),
    recipientUserId: text("recipient_user_id").references(() => user.id, {
      onDelete: "cascade",
    }),
    message: jsonb("message")
      .$type<import("../modules/notifications/core/models/notification.ts").NotificationMessage>()
      .notNull(),
    status: text("status")
      .$type<"pending" | "sending" | "sent" | "failed" | "skipped">()
      .notNull()
      .default("pending"),
    attempts: integer("attempts").notNull().default(0),
    availableAt: ts("available_at").notNull().defaultNow(),
    claimToken: uuid("claim_token"),
    lastError: text("last_error"),
    createdAt: ts("created_at").notNull().defaultNow(),
    finishedAt: ts("finished_at"),
  },
  (t) => [
    index("notification_due_idx").on(t.status, t.availableAt),
    uniqueIndex("notification_event_recipient_unique").on(t.eventId, t.channel, t.recipientUserId),
    check(
      "notification_status",
      sql`${t.status} in ('pending', 'sending', 'sent', 'failed', 'skipped')`,
    ),
    check("notification_attempts", sql`${t.attempts} >= 0 AND ${t.attempts} <= 8`),
    check("notification_channel", sql`${t.channel} in ('slack', 'discord', 'email')`),
  ],
);

// Contract evidence, separate from optional analytics consent.
export const termsAcceptances = pgTable(
  "terms_acceptances",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    version: text("version").notNull(),
    acceptedAt: ts("accepted_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.version] })],
);
export const accountClosures = pgTable("account_closures", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id),
  closedAt: ts("closed_at").notNull().defaultNow(),
});
export const privacyRequests = pgTable(
  "privacy_requests",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    kind: text("kind").$type<"closure" | "erasure">().notNull(),
    status: text("status")
      .$type<"pending" | "blocked" | "retained" | "approved" | "completed">()
      .notNull()
      .default("pending"),
    note: text("note").notNull().default(""),
    requestedAt: ts("requested_at").notNull().defaultNow(),
    decidedAt: ts("decided_at"),
    decidedBy: text("decided_by").references(() => user.id),
    decisionReason: text("decision_reason"),
    reviewAt: ts("review_at"),
    completedAt: ts("completed_at"),
  },
  (t) => [
    check("privacy_request_kind", sql`${t.kind} in ('closure','erasure')`),
    check(
      "privacy_request_status",
      sql`${t.status} in ('pending','blocked','retained','approved','completed')`,
    ),
    uniqueIndex("privacy_open_case")
      .on(t.userId, t.kind)
      .where(sql`${t.status} <> 'completed'`),
  ],
);

// Owner-written suppression evidence. No mapping back to an account is kept.
export const telemetryPrivacySuppressions = pgTable("telemetry_privacy_suppressions", {
  identifierHash: text("identifier_hash").primaryKey(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export * from "./retention-schema.ts";
export * from "./seed-observations-schema.ts";
export * from "./seeds-genotype-assignment-schema.ts";
export * from "./seeds-harvest-schema.ts";
export * from "./seeds-import-schema.ts";
export * from "./seeds-metadata-schema.ts";
export * from "./seeds-schema.ts";
export * from "./seeds-stock-schema.ts";
export * from "./seeds-trials-schema.ts";
