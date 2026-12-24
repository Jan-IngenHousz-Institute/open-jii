import { sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { primaryKey, check, foreignKey, index, unique, uniqueIndex } from "drizzle-orm/pg-core";
import {
  pgTable,
  text,
  varchar,
  timestamp,
  boolean,
  jsonb,
  pgEnum,
  uuid,
  integer,
  bigint,
  decimal,
  customType,
  vector,
  date,
} from "drizzle-orm/pg-core";

// Child table updated_at triggers are migration-only; drizzle-kit db:push does not install them.
// See postgres/migrations/0065_cynical_zuras.sql.
// UTC timestamps helper
const timestamps = {
  createdAt: timestamp("created_at")
    .default(sql`(now() AT TIME ZONE 'UTC')`)
    .notNull(),
  updatedAt: timestamp("updated_at")
    .default(sql`(now() AT TIME ZONE 'UTC')`)
    .$onUpdate(() => sql`(now() AT TIME ZONE 'UTC')`)
    .notNull(),
};

// Postgres tsvector column for full-text search. The actual GENERATED ALWAYS expression and the
// GIN / pg_trgm indexes are defined in the migration SQL (postgres/migrations/00xx_*_search*.sql),
// as they reference helper functions and operator classes drizzle-kit cannot serialise reliably.
// This column is excluded from API responses (stripped in repositories + omitted from DTO schemas).
// The 'english' config below must match FTS_CONFIG in apps/backend/src/common/utils/fts.ts, which
// builds the matching tsquery at search time.
const tsvector = customType<{ data: string }>({
  dataType() {
    return "tsvector";
  },
});

// postgres-js already parses jsonb values. Drizzle's built-in jsonb column
// parses string driver values a second time, which corrupts valid string
// documents such as "[1,2]" into arrays. Keep the normal write serialization,
// but trust this repository's sole driver on reads.
const postgresJsJsonb = customType<{ data: unknown; driverData: unknown }>({
  dataType() {
    return "jsonb";
  },
  toDriver(value) {
    return JSON.stringify(value);
  },
  fromDriver(value) {
    return value;
  },
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  registered: boolean("registered").notNull().default(false),
  ...timestamps,
});

export const sessions = pgTable("sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  expiresAt: timestamp("expires_at").notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  // Better Auth organization plugin: the user's currently active organization.
  activeOrganizationId: uuid("active_organization_id").references(() => organizations.id, {
    onDelete: "set null",
  }),
  // Better Auth organization plugin (teams): the session's active team.
  activeTeamId: uuid("active_team_id").references(() => teams.id, {
    onDelete: "set null",
  }),
  ...timestamps,
});

export const accounts = pgTable("accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at"),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
  scope: text("scope"),
  idToken: text("id_token"),
  password: text("password"),
  ...timestamps,
});

export const verifications = pgTable("verifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  ...timestamps,
});

// Rate Limit Table - for Better Auth rate limiting
export const rateLimits = pgTable("rate_limits", {
  id: uuid("id").primaryKey().defaultRandom(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull().default(0),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

export const signInEmailRateLimits = pgTable(
  "sign_in_email_rate_limits",
  {
    key: text("key").primaryKey(),
    count: integer("count").notNull(),
    startedAt: bigint("started_at", { mode: "number" }).notNull(),
  },
  (table) => [index("sign_in_email_rate_limits_started_at_idx").on(table.startedAt)],
);

// API Keys Table - for the Better Auth api-key plugin. Owner column is
// referenceId (not userId) in the plugin's model at 1.6.23.
export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    configId: text("config_id").notNull().default("default"),
    name: text("name"),
    start: text("start"),
    prefix: text("prefix"),
    key: text("key").notNull(),
    referenceId: uuid("reference_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    refillInterval: bigint("refill_interval", { mode: "number" }),
    refillAmount: integer("refill_amount"),
    lastRefillAt: timestamp("last_refill_at"),
    enabled: boolean("enabled").notNull().default(true),
    rateLimitEnabled: boolean("rate_limit_enabled").notNull().default(true),
    rateLimitTimeWindow: bigint("rate_limit_time_window", { mode: "number" }),
    rateLimitMax: integer("rate_limit_max"),
    requestCount: integer("request_count").notNull().default(0),
    remaining: integer("remaining"),
    lastRequest: timestamp("last_request"),
    expiresAt: timestamp("expires_at"),
    permissions: text("permissions"),
    metadata: text("metadata"),
    ...timestamps,
  },
  (t) => [
    index("api_keys_key_idx").on(t.key),
    index("api_keys_reference_id_idx").on(t.referenceId),
    index("api_keys_config_id_idx").on(t.configId),
  ],
);

// Passkeys Table - for the Better Auth passkey plugin (WebAuthn credentials).
export const passkeys = pgTable(
  "passkeys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name"),
    publicKey: text("public_key").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    credentialID: text("credential_id").notNull(),
    counter: integer("counter").notNull().default(0),
    deviceType: text("device_type").notNull(),
    backedUp: boolean("backed_up").notNull().default(false),
    transports: text("transports"),
    aaguid: text("aaguid"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("passkeys_credential_id_uniq").on(t.credentialID),
    index("passkeys_user_idx").on(t.userId),
  ],
);

export const jwks = pgTable("jwks", {
  id: uuid("id").primaryKey().defaultRandom(),
  publicKey: text("public_key").notNull(),
  privateKey: text("private_key").notNull(),
  alg: text("alg"),
  crv: text("crv"),
  createdAt: timestamp("created_at").notNull(),
  expiresAt: timestamp("expires_at"),
});

export const oauthClients = pgTable(
  "oauth_clients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: text("client_id").notNull().unique(),
    clientSecret: text("client_secret"),
    clientDiscoveryId: text("client_discovery_id"),
    disabled: boolean("disabled").default(false),
    skipConsent: boolean("skip_consent"),
    enableEndSession: boolean("enable_end_session"),
    subjectType: text("subject_type"),
    scopes: text("scopes").array(),
    clientCredentialsScopes: text("client_credentials_scopes").array(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    name: text("name"),
    uri: text("uri"),
    icon: text("icon"),
    contacts: text("contacts").array(),
    tos: text("tos"),
    policy: text("policy"),
    softwareId: text("software_id"),
    softwareVersion: text("software_version"),
    softwareStatement: text("software_statement"),
    redirectUris: text("redirect_uris").array().notNull(),
    postLogoutRedirectUris: text("post_logout_redirect_uris").array(),
    backchannelLogoutUri: text("backchannel_logout_uri"),
    backchannelLogoutSessionRequired: boolean("backchannel_logout_session_required"),
    tokenEndpointAuthMethod: text("token_endpoint_auth_method"),
    applicationType: text("application_type"),
    jwks: text("jwks"),
    jwksUri: text("jwks_uri"),
    grantTypes: text("grant_types").array(),
    responseTypes: text("response_types").array(),
    requirePKCE: boolean("require_pkce"),
    dpopBoundAccessTokens: boolean("dpop_bound_access_tokens"),
    referenceId: text("reference_id"),
    metadata: postgresJsJsonb("metadata"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
  },
  (t) => [index("oauth_clients_user_idx").on(t.userId)],
);

export const oauthResources = pgTable("oauth_resources", {
  id: uuid("id").primaryKey().defaultRandom(),
  identifier: text("identifier").notNull().unique(),
  name: text("name").notNull(),
  accessTokenTtl: integer("access_token_ttl"),
  refreshTokenTtl: integer("refresh_token_ttl"),
  signingAlgorithm: text("signing_algorithm"),
  signingKeyId: text("signing_key_id"),
  allowedScopes: text("allowed_scopes").array(),
  customClaims: postgresJsJsonb("custom_claims"),
  dpopBoundAccessTokensRequired: boolean("dpop_bound_access_tokens_required"),
  disabled: boolean("disabled"),
  policyVersion: integer("policy_version"),
  metadata: postgresJsJsonb("metadata"),
  createdAt: timestamp("created_at"),
  updatedAt: timestamp("updated_at"),
});

export const oauthClientResources = pgTable(
  "oauth_client_resources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClients.clientId, { onDelete: "cascade" }),
    resourceId: text("resource_id").notNull(),
    metadata: postgresJsJsonb("metadata"),
    createdAt: timestamp("created_at"),
  },
  (t) => [
    foreignKey({
      name: "oauth_client_resources_resource_fk",
      columns: [t.resourceId],
      foreignColumns: [oauthResources.identifier],
    }).onDelete("cascade"),
    unique("oauth_client_resources_client_resource_key").on(t.clientId, t.resourceId),
    index("oauth_client_resources_resource_idx").on(t.resourceId),
  ],
);

export const oauthConsents = pgTable(
  "oauth_consents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClients.clientId, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    referenceId: text("reference_id"),
    resources: text("resources").array(),
    requestedUserInfoClaims: text("requested_user_info_claims").array(),
    scopes: text("scopes").array().notNull(),
    writeGrantVersion: integer("write_grant_version").notNull().default(1),
    writePolicyVersion: integer("write_policy_version").notNull().default(1),
    writeDeclined: boolean("write_declined").notNull().default(false),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
  },
  (t) => [
    unique("oauth_consents_client_user_key").on(t.clientId, t.userId),
    index("oauth_consents_user_idx").on(t.userId),
  ],
);

// Deleting a consent atomically revokes its stored tokens, including concurrent refreshes.
export const oauthRefreshTokens = pgTable(
  "oauth_refresh_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    token: text("token").notNull().unique(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClients.clientId, { onDelete: "cascade" }),
    sessionId: uuid("session_id").references(() => sessions.id, { onDelete: "set null" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    referenceId: text("reference_id"),
    authorizationCodeId: text("authorization_code_id"),
    resources: text("resources").array(),
    requestedUserInfoClaims: text("requested_user_info_claims").array(),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").notNull(),
    revoked: timestamp("revoked"),
    rotatedAt: timestamp("rotated_at"),
    rotationReplayResponse: text("rotation_replay_response"),
    rotationReplayExpiresAt: timestamp("rotation_replay_expires_at"),
    authTime: timestamp("auth_time"),
    confirmation: postgresJsJsonb("confirmation"),
    scopes: text("scopes").array().notNull(),
  },
  (t) => [
    foreignKey({
      name: "oauth_refresh_tokens_consent_fk",
      columns: [t.clientId, t.userId],
      foreignColumns: [oauthConsents.clientId, oauthConsents.userId],
    }).onDelete("cascade"),
    index("oauth_refresh_tokens_client_idx").on(t.clientId),
    index("oauth_refresh_tokens_session_idx").on(t.sessionId),
    index("oauth_refresh_tokens_user_idx").on(t.userId),
    index("oauth_refresh_tokens_code_idx").on(t.authorizationCodeId),
  ],
);

export const oauthAccessTokens = pgTable(
  "oauth_access_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    token: text("token").notNull().unique(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClients.clientId, { onDelete: "cascade" }),
    sessionId: uuid("session_id").references(() => sessions.id, { onDelete: "set null" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    referenceId: text("reference_id"),
    authorizationCodeId: text("authorization_code_id"),
    resources: text("resources").array(),
    requestedUserInfoClaims: text("requested_user_info_claims").array(),
    refreshId: uuid("refresh_id").references(() => oauthRefreshTokens.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").notNull(),
    revoked: timestamp("revoked"),
    confirmation: postgresJsJsonb("confirmation"),
    scopes: text("scopes").array().notNull(),
  },
  (t) => [
    foreignKey({
      name: "oauth_access_tokens_consent_fk",
      columns: [t.clientId, t.userId],
      foreignColumns: [oauthConsents.clientId, oauthConsents.userId],
    }).onDelete("cascade"),
    index("oauth_access_tokens_client_idx").on(t.clientId),
    index("oauth_access_tokens_session_idx").on(t.sessionId),
    index("oauth_access_tokens_user_idx").on(t.userId),
    index("oauth_access_tokens_code_idx").on(t.authorizationCodeId),
    index("oauth_access_tokens_refresh_idx").on(t.refreshId),
  ],
);

export const oauthClientAssertions = pgTable("oauth_client_assertions", {
  id: text("id")
    .primaryKey()
    .default(sql`gen_random_uuid()::text`),
  expiresAt: timestamp("expires_at").notNull(),
});

// Organization Types Enum
export const organizationTypeEnum = pgEnum("organization_type", [
  "research_institute",
  "non_profit",
  "private_company",
  "government_agency",
  "university",
]);

// Sensor Family Enum
export const sensorFamilyEnum = pgEnum("sensor_family", [
  "multispeq",
  "ambyte",
  "minipar",
  "generic",
  "ambit",
  "mobile",
]);

export interface ProfileLink {
  label: string;
  url: string;
}

// Profiles Table
export const profiles = pgTable("profiles", {
  id: uuid("id").primaryKey().defaultRandom(),
  firstName: varchar("first_name", { length: 100 }).notNull(),
  lastName: varchar("last_name", { length: 100 }).notNull(),
  bio: text("bio"),
  avatarUrl: varchar("avatar_url", { length: 500 }),
  position: varchar("position", { length: 120 }),
  affiliation: varchar("affiliation", { length: 200 }),
  // Bare ROR identifier of the affiliation; cleared whenever the affiliation text changes.
  affiliationRor: varchar("affiliation_ror", { length: 9 }),
  // ISO 3166-1 alpha-2 code.
  country: varchar("country", { length: 2 }),
  links: postgresJsJsonb("links")
    .$type<ProfileLink[]>()
    .notNull()
    .default(sql`'[]'::jsonb`),
  researchInterests: text("research_interests")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  activated: boolean("activated").default(true).notNull(),
  deletedAt: timestamp("deleted_at"),
  whatsNewLastSeenAt: timestamp("whats_new_last_seen_at"),
  orcidImportedAt: timestamp("orcid_imported_at"),
  userId: uuid("user_id")
    .references(() => users.id)
    .unique()
    .notNull(),
  ...timestamps,
});

// Resource visibility (macros/protocols/workbooks; experiments have their own
// experiment_visibility enum with identical values). Affects read access only.
export const visibilityEnum = pgEnum("visibility", ["private", "public"]);

// Org-wide base permission for plain members. none = explicit grant required;
// read = read every org resource; admin = manage every org resource. Owners/admins
// always have full access; explicit resource grants override this baseline.
export const orgBasePermissionEnum = pgEnum("org_base_permission", ["none", "read", "admin"]);

// Organizations Table.
// Backs the Better Auth organization plugin (model "organization"): the plugin
// owns slug/logo/metadata; type/description/website/location are openJII
// additionalFields kept from the original organizations table.
export const organizations = pgTable("organizations", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: varchar("name", { length: 255 }).notNull(),
  slug: varchar("slug", { length: 255 }).unique().notNull(),
  logo: text("logo"),
  metadata: text("metadata"),
  type: organizationTypeEnum("type"),
  description: text("description"),
  website: varchar("website", { length: 255 }),
  location: text("location"),
  // The bare ROR identifier, such as 04qw24q55. Not unique: organizations may share a record.
  rorId: varchar("ror_id", { length: 9 }),
  // Baseline access a plain member gets to this org's resources (default read).
  basePermission: orgBasePermissionEnum("base_permission").default("read").notNull(),
  // Directory listing. Private by default, so an organization is only discoverable
  // once somebody deliberately publishes it; personal organizations stay private.
  visibility: visibilityEnum("visibility").default("private").notNull(),
  ...timestamps,
  // Weighted full-text search vector: name (A) + description (B) + location (C), so "Amsterdam"
  // finds the organizations based there while still ranking below a name or description hit. The
  // `type` enum is matched at query time (enum->text casts are not immutable, so they can't live
  // in a generated column).
  searchVector: tsvector("search_vector").generatedAlwaysAs(
    (): SQL =>
      sql`setweight(to_tsvector('english', coalesce(${organizations.name}, '')), 'A') || setweight(to_tsvector('english', coalesce(${organizations.description}, '')), 'B') || setweight(to_tsvector('english', coalesce(${organizations.location}, '')), 'C')`,
  ),
});

// Organization Members (Better Auth organization plugin, model "member").
// Per-org role string (owner/admin/member + future custom roles). Distinct from
// experimentMembers, which becomes the per-resource grant layer in a later phase.
export const organizationMembers = pgTable(
  "organization_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").default("member").notNull(),
    // The member's choice to list this organization on their profile. Not declared to Better Auth.
    showOnProfile: boolean("show_on_profile").default(false).notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("organization_members_org_user_uniq").on(t.organizationId, t.userId),
    index("organization_members_user_idx").on(t.userId),
  ],
);

// Organization Invitations (Better Auth organization plugin, model "invitation").
// Separate from the legacy `invitations` table (platform/experiment), which is kept
// during the transition and deprecated later.
export const organizationInvitations = pgTable(
  "organization_invitations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    // The address the invitation was sent to, once the invitee's account has moved it to
    // their new one. What the organization's managers are shown.
    invitedEmail: text("invited_email"),
    role: text("role"),
    status: text("status").default("pending").notNull(),
    inviterId: uuid("inviter_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // Better Auth teams: optional team the invite is for.
    teamId: uuid("team_id").references(() => teams.id, { onDelete: "set null" }),
    expiresAt: timestamp("expires_at").notNull(),
    ...timestamps,
  },
  // Every sign-in looks up the signer's pending invitations by email, so this
  // lookup is on the hot path of authentication rather than of an org screen.
  (t) => [index("organization_invitations_email_status_idx").on(t.email, t.status)],
);

// Teams (Better Auth organization plugin, model "team"): a sub-group within an org.
export const teams = pgTable(
  "teams",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: varchar("name", { length: 255 }).notNull(),
    memberCount: integer("member_count").notNull().default(0),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    ...timestamps,
  },
  (t) => [index("teams_organization_idx").on(t.organizationId)],
);

// Team Members (Better Auth organization plugin, model "teamMember").
export const teamMembers = pgTable(
  "team_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    membershipKey: text("membership_key"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("team_members_team_user_uniq").on(t.teamId, t.userId),
    uniqueIndex("team_members_membership_key_uniq").on(t.membershipKey),
    index("team_members_user_idx").on(t.userId),
  ],
);

// Experiments Table
// Experiment Status Enum
// Provisioning statuses removed - with centrum consolidation, all experiments use single schema
export const experimentStatusEnum = pgEnum("experiment_status", [
  "active",
  "stale",
  "archived",
  "published",
]);

// Experiment Visibility Enum
export const experimentVisibilityEnum = pgEnum("experiment_visibility", ["private", "public"]);

// The database advances these on every UPDATE, including writes outside Drizzle.
const rowRevision = customType<{ data: string; driverData: string }>({
  dataType: () => "bigint",
  fromDriver: String,
});

export const experiments = pgTable(
  "experiments",
  {
    revision: rowRevision("revision")
      .default(sql`1`)
      .notNull(),
    id: uuid("id").primaryKey().defaultRandom(),
    name: varchar("name", { length: 255 }).notNull().unique(),
    description: text("description"),
    status: experimentStatusEnum("status").default("active").notNull(),
    visibility: experimentVisibilityEnum("visibility").default("public").notNull(),
    embargoUntil: timestamp("embargo_until")
      .default(sql`((now() AT TIME ZONE 'UTC') + interval '90 days')`)
      .notNull(),
    anonymizeContributors: boolean("anonymize_contributors").default(false).notNull(),
    workbookId: uuid("workbook_id").references(() => workbooks.id, { onDelete: "set null" }),
    workbookVersionId: uuid("workbook_version_id").references(() => workbookVersions.id, {
      onDelete: "set null",
    }),
    createdBy: uuid("created_by")
      .references(() => users.id)
      .notNull(),
    // Owning organization (nullable during transition; backfilled to the creator's
    // personal org). Experiments already carry visibility above.
    // RESTRICT, like every other org-owned resource: deleting an organization is
    // refused while it still owns work, and the constraint is what holds when a
    // transfer lands after the delete path counted.
    organizationId: uuid("organization_id").references(() => organizations.id, {
      onDelete: "restrict",
    }),
    ...timestamps,
    // Weighted full-text search vector: name (A) + description (B). See migration for the
    // GENERATED ALWAYS expression and the GIN index. Excluded from API responses.
    searchVector: tsvector("search_vector").generatedAlwaysAs(
      (): SQL =>
        sql`setweight(to_tsvector('english', coalesce(${experiments.name}, '')), 'A') || setweight(to_tsvector('english', coalesce(${experiments.description}, '')), 'B')`,
    ),
  },
  (t) => [index("experiments_organization_id_idx").on(t.organizationId)],
);

export const experimentMembersEnum = pgEnum("experiment_members_role", ["admin", "member"]);
/**
 * Experiment Members (Associative Table) — **DORMANT**.
 *
 * Superseded by `resourceGrants`: access is decided entirely by grants and nothing
 * reads this table. The only remaining writes are referential cleanup (experiment
 * delete and account deletion), because the FKs have no cascade. Left physically
 * intact with its rows frozen until its fate is decided separately — nothing should
 * start using it again; add a grant instead.
 */
export const experimentMembers = pgTable(
  "experiment_members",
  {
    experimentId: uuid("experiment_id")
      .references(() => experiments.id)
      .notNull(),
    userId: uuid("user_id")
      .references(() => users.id)
      .notNull(),
    role: experimentMembersEnum("role").default("member").notNull(),
    joinedAt: timestamp("joined_at")
      .default(sql`(now() AT TIME ZONE 'UTC')`)
      .notNull(),
  },
  (table) => [primaryKey({ columns: [table.experimentId, table.userId] })],
);

// Invitation Status Enum
export const invitationStatusEnum = pgEnum("invitation_status", ["pending", "accepted", "revoked"]);

// Invitation Resource Type Enum
export const invitationResourceTypeEnum = pgEnum("invitation_resource_type", [
  "platform",
  "experiment",
]);

// Invitations Table
export const invitations = pgTable(
  "invitations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    resourceType: invitationResourceTypeEnum("resource_type").notNull(),
    resourceId: uuid("resource_id"),
    email: text("email").notNull(),
    // The address the invitation was sent to, once the invitee's account has moved it to
    // their new one. What the resource's managers are shown.
    invitedEmail: text("invited_email"),
    // The access tier granted on acceptance, as a `resourceGrants` role: 'admin' or
    // the read-and-contribute tier 'viewer'. Written only from `InvitationTier`.
    role: text("role").default("viewer").notNull(),
    status: invitationStatusEnum("status").default("pending").notNull(),
    invitedBy: uuid("invited_by")
      .references(() => users.id)
      .notNull(),
    ...timestamps,
  },
  (table) => [
    check(
      "resource_id_check",
      sql`(${table.resourceType} = 'platform' AND ${table.resourceId} IS NULL) OR (${table.resourceType} != 'platform' AND ${table.resourceId} IS NOT NULL)`,
    ),
    // Same hot path as the org invitations index above: resolved on every sign-in.
    index("invitations_email_status_idx").on(table.email, table.status),
  ],
);

// Join Request Status Enum
export const joinRequestStatusEnum = pgEnum("join_request_status", [
  "pending",
  "approved",
  "rejected",
  "cancelled",
]);

// Experiment Join Requests Table
export const experimentJoinRequests = pgTable(
  "experiment_join_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    experimentId: uuid("experiment_id")
      .references(() => experiments.id, { onDelete: "cascade" })
      .notNull(),
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    message: varchar("message", { length: 250 }),
    status: joinRequestStatusEnum("status").default("pending").notNull(),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at"),
    ...timestamps,
  },
  (table) => [
    // At most one pending request per (experiment, user); resolved rows are not deduped.
    uniqueIndex("experiment_join_requests_pending_uniq")
      .on(table.experimentId, table.userId)
      .where(sql`${table.status} = 'pending'`),
    index("experiment_join_requests_experiment_idx").on(table.experimentId),
  ],
);

// Experiment Join Codes Table
export const experimentJoinCodes = pgTable(
  "experiment_join_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    experimentId: uuid("experiment_id")
      .references(() => experiments.id, { onDelete: "cascade" })
      .notNull(),
    // Normalized 8-glyph value, no hyphen. Plaintext on purpose: the organizer
    // re-displays it, so a hash would break the product.
    code: varchar("code", { length: 8 }).notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    expiresAt: timestamp("expires_at"),
    revokedAt: timestamp("revoked_at"),
    redemptionCount: integer("redemption_count").default(0).notNull(),
    ...timestamps,
  },
  (table) => [
    // Unique across every row, revoked ones included: a code printed for a past
    // event must never resolve to a different experiment later.
    uniqueIndex("experiment_join_codes_code_uniq").on(table.code),
    // At most one live code per experiment; revoked rows are kept for the audit.
    uniqueIndex("experiment_join_codes_active_uniq")
      .on(table.experimentId)
      .where(sql`${table.revokedAt} IS NULL`),
    index("experiment_join_codes_experiment_idx").on(table.experimentId),
  ],
);

export const experimentExportStatusEnum = pgEnum("experiment_export_status", [
  "queued",
  "pending",
  "running",
  "completed",
  "failed",
  "expired",
]);

export const experimentExportFormatEnum = pgEnum("experiment_export_format", [
  "csv",
  "ndjson",
  "json-array",
  "parquet",
  "xlsx",
]);

export const experimentExportErrorCodeEnum = pgEnum("experiment_export_error_code", [
  "no_data",
  "too_many_rows_for_format",
  "unknown",
]);

export interface ExperimentExportPart {
  name: string;
  sizeBytes: number;
}

// Experiment Data Exports Table. The export job writes the files; this row is the only record
// of them, created before the job starts and moved along by the backend as the run progresses.
export const experimentExports = pgTable(
  "experiment_exports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    experimentId: uuid("experiment_id")
      .references(() => experiments.id, { onDelete: "cascade" })
      .notNull(),
    tableName: text("table_name").notNull(),
    format: experimentExportFormatEnum("format").notNull(),
    anonymizeContributors: boolean("anonymize_contributors").notNull(),
    status: experimentExportStatusEnum("status").default("queued").notNull(),
    jobRunId: bigint("job_run_id", { mode: "number" }),
    rowCount: bigint("row_count", { mode: "number" }),
    totalBytes: bigint("total_bytes", { mode: "number" }),
    parts: postgresJsJsonb("parts").$type<ExperimentExportPart[]>(),
    errorCode: experimentExportErrorCodeEnum("error_code"),
    createdBy: uuid("created_by")
      .references(() => users.id)
      .notNull(),
    // Whoever asked for the same export while it ran; they hear how it ended too.
    watcherIds: uuid("watcher_ids")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    completedAt: timestamp("completed_at"),
    expiresAt: timestamp("expires_at"),
    // Set once whoever asked has been told how the export ended; until then each pass tries again.
    announcedAt: timestamp("announced_at"),
    ...timestamps,
  },
  (table) => [
    index("experiment_exports_table_idx").on(table.experimentId, table.tableName, table.createdAt),
    // One export in flight per table, format and anonymisation; a second request joins it.
    uniqueIndex("experiment_exports_in_flight_uniq")
      .on(table.experimentId, table.tableName, table.format, table.anonymizeContributors)
      .where(sql`${table.status} IN ('queued', 'pending', 'running')`),
    index("experiment_exports_in_flight_idx")
      .on(table.status)
      .where(sql`${table.status} IN ('queued', 'pending', 'running')`),
  ],
);

export const experimentUploadStatusEnum = pgEnum("experiment_upload_status", [
  "receiving",
  "queued",
  "pending",
  "running",
  "completed",
  "failed",
]);

export const experimentUploadSourceKindEnum = pgEnum("experiment_upload_source_kind", [
  "ambyte",
  "csv",
  "tsv",
  "parquet",
  "json",
  "ndjson",
]);

export const experimentUploadTargetKindEnum = pgEnum("experiment_upload_target_kind", [
  "new",
  "existing",
]);

export const experimentUploadErrorCodeEnum = pgEnum("experiment_upload_error_code", [
  "no_files",
  "no_rows",
  "not_queryable",
  "transfer_interrupted",
  "unknown",
]);

export interface ExperimentUploadRejectedFile {
  name: string;
  reason: "unparseable" | "no_rows";
}

// Experiment Data Uploads Table. The upload job writes the rows into the experiment's tables; this
// row is the only record of the upload, created as its files start arriving and moved along by the
// backend as the run progresses.
export const experimentUploads = pgTable(
  "experiment_uploads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    experimentId: uuid("experiment_id")
      .references(() => experiments.id, { onDelete: "cascade" })
      .notNull(),
    // The four columns below are null only on uploads carried over from the old Delta history.
    uploadTableId: uuid("upload_table_id"),
    uploadTableName: text("upload_table_name"),
    targetKind: experimentUploadTargetKindEnum("target_kind"),
    uploadDirectory: text("upload_directory"),
    sourceKind: experimentUploadSourceKindEnum("source_kind").notNull(),
    status: experimentUploadStatusEnum("status").default("receiving").notNull(),
    jobRunId: bigint("job_run_id", { mode: "number" }),
    fileCount: integer("file_count"),
    rowCount: bigint("row_count", { mode: "number" }),
    rejectedFiles: postgresJsJsonb("rejected_files").$type<ExperimentUploadRejectedFile[]>(),
    errorCode: experimentUploadErrorCodeEnum("error_code"),
    createdBy: uuid("created_by")
      .references(() => users.id)
      .notNull(),
    completedAt: timestamp("completed_at"),
    // Set once the uploader has been told how the upload ended; until then each pass tries again.
    announcedAt: timestamp("announced_at"),
    ...timestamps,
  },
  (table) => [
    index("experiment_uploads_experiment_idx").on(table.experimentId, table.createdAt),
    // A new table's name is taken while its first upload is in flight, before the table list shows it.
    uniqueIndex("experiment_uploads_new_table_uniq")
      .on(table.experimentId, table.uploadTableName)
      .where(
        sql`${table.targetKind} = 'new' AND ${table.status} IN ('receiving', 'queued', 'pending', 'running')`,
      ),
    index("experiment_uploads_in_flight_idx")
      .on(table.status)
      .where(sql`${table.status} IN ('receiving', 'queued', 'pending', 'running')`),
  ],
);

// Organization Join Requests Table
export const organizationJoinRequests = pgTable(
  "organization_join_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .references(() => organizations.id, { onDelete: "cascade" })
      .notNull(),
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    message: varchar("message", { length: 250 }),
    status: joinRequestStatusEnum("status").default("pending").notNull(),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at"),
    ...timestamps,
  },
  (table) => [
    // At most one pending request per (organization, user); resolved rows are not deduped.
    uniqueIndex("organization_join_requests_pending_uniq")
      .on(table.organizationId, table.userId)
      .where(sql`${table.status} = 'pending'`),
    index("organization_join_requests_organization_idx").on(table.organizationId),
  ],
);

// Audit Log Table
export const auditLogs = pgTable("audit_logs", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .references(() => users.id)
    .notNull(),
  action: text("action").notNull(),
  timestamp: timestamp("timestamp")
    .default(sql`(now() AT TIME ZONE 'UTC')`)
    .notNull(),
  details: jsonb("details"),
});

// One row per recipient per event. `type` and `resource_type` are text, validated by
// the registry in @repo/api, so a new notification type needs no migration. `params`
// holds display values captured at the time, so a row still reads correctly after
// its subject is renamed or deleted.
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    recipientId: uuid("recipient_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    type: text("type").notNull(),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    // Polymorphic like resource_grants, so the id carries no FK.
    resourceType: text("resource_type"),
    resourceId: uuid("resource_id"),
    params: jsonb("params").$type<Record<string, string>>().default({}).notNull(),
    // Set by producers whose events can arrive twice, such as webhook retries.
    dedupeKey: text("dedupe_key"),
    readAt: timestamp("read_at"),
    ...timestamps,
  },
  (table) => [
    index("notifications_recipient_created_idx").on(table.recipientId, table.createdAt.desc()),
    index("notifications_recipient_unread_idx")
      .on(table.recipientId)
      .where(sql`${table.readAt} IS NULL`),
    uniqueIndex("notifications_recipient_dedupe_uniq")
      .on(table.recipientId, table.dedupeKey)
      .where(sql`${table.dedupeKey} IS NOT NULL`),
  ],
);

// A missing row means the category default from NOTIFICATION_CATEGORIES applies.
export const notificationPreferences = pgTable(
  "notification_preferences",
  {
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    category: text("category").notNull(),
    channel: text("channel").notNull(),
    enabled: boolean("enabled").notNull(),
    ...timestamps,
  },
  (table) => [primaryKey({ columns: [table.userId, table.category, table.channel] })],
);

// Every write the newsletter provider is owed, run one at a time per address in `seq` order.
// Writers lock each address first (`lock_newsletter_addresses`), so that order is also the order
// they committed in. An email change's `move` row is written by a trigger on `users`, in the
// change's own transaction; the function and the trigger live in migration 0071, outside the
// schema drizzle-kit tracks.
export const newsletterOperations = pgTable(
  "newsletter_operations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
    kind: text("kind").notNull(),
    // Empty for the public sign-up form. Kept when the account row itself goes, so an erasure
    // still owed is not lost with it.
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    address: text("address").notNull(),
    toAddress: text("to_address"),
    status: text("status").default("pending").notNull(),
    result: text("result"),
    // The request that wrote it stopped waiting and told the person it did not work, while its
    // call was under way: that call may still finish, but a failure ends the row.
    abandoned: boolean("abandoned").default(false).notNull(),
    attempts: integer("attempts").default(0).notNull(),
    nextAttemptAt: timestamp("next_attempt_at")
      .default(sql`(now() AT TIME ZONE 'UTC')`)
      .notNull(),
    claimedAt: timestamp("claimed_at"),
    lastError: text("last_error"),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("newsletter_operations_seq_idx").on(table.seq),
    index("newsletter_operations_address_idx").on(table.address),
    index("newsletter_operations_to_address_idx").on(table.toAddress),
    index("newsletter_operations_user_idx").on(table.userId),
    check(
      "newsletter_operations_kind_check",
      sql`${table.kind} IN ('move', 'subscribe', 'subscribe_pending', 'unsubscribe', 'erase')`,
    ),
    check(
      "newsletter_operations_status_check",
      sql`${table.status} IN ('pending', 'done', 'failed', 'owed')`,
    ),
    check(
      "newsletter_operations_to_address_check",
      sql`(${table.kind} = 'move') = (${table.toAddress} IS NOT NULL)`,
    ),
  ],
);

// One row per email owed for a notification. Nothing rendered is stored: the worker
// re-reads the recipient and actor at send time, so a Contentful edit or a changed
// address is picked up until the moment of sending. `channel` and `status` are text,
// validated at the edges like `notifications.type`.
export const notificationDeliveries = pgTable(
  "notification_deliveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    notificationId: uuid("notification_id")
      .references(() => notifications.id, { onDelete: "cascade" })
      .notNull(),
    channel: text("channel").notNull(),
    status: text("status").default("pending").notNull(),
    attempts: integer("attempts").default(0).notNull(),
    nextAttemptAt: timestamp("next_attempt_at")
      .default(sql`(now() AT TIME ZONE 'UTC')`)
      .notNull(),
    claimedAt: timestamp("claimed_at"),
    sentAt: timestamp("sent_at"),
    lastError: text("last_error"),
    ...timestamps,
  },
  (table) => [
    // The claim's "pending and due, or a claim past its lease" scan.
    index("notification_deliveries_due_idx").on(table.status, table.nextAttemptAt),
    index("notification_deliveries_notification_idx").on(table.notificationId),
  ],
);

// Protocols Table
export const protocols = pgTable(
  "protocols",
  {
    revision: rowRevision("revision")
      .default(sql`1`)
      .notNull(),
    id: uuid("id").primaryKey().defaultRandom(),
    name: varchar("name", { length: 255 }).notNull().unique(),
    description: text("description"),
    code: postgresJsJsonb("code").notNull(),
    family: sensorFamilyEnum("family").notNull(),
    sortOrder: integer("sort_order"),
    createdBy: uuid("created_by")
      .references(() => users.id)
      .notNull(),
    // Source protocol this was forked from (a copy made by a non-creator so they
    // can edit it); null for originals.
    forkedFrom: uuid("forked_from").references((): AnyPgColumn => protocols.id, {
      onDelete: "set null",
    }),
    organizationId: uuid("organization_id").references(() => organizations.id, {
      onDelete: "restrict",
    }),
    visibility: visibilityEnum("visibility").default("public").notNull(),
    ...timestamps,
    // Weighted full-text search vector: name (A) + description (B). The `family` enum is matched at
    // query time (enum->text casts are not immutable, so they can't live in a generated column).
    searchVector: tsvector("search_vector").generatedAlwaysAs(
      (): SQL =>
        sql`setweight(to_tsvector('english', coalesce(${protocols.name}, '')), 'A') || setweight(to_tsvector('english', coalesce(${protocols.description}, '')), 'B')`,
    ),
  },
  (t) => [index("protocols_organization_id_idx").on(t.organizationId)],
);

// Macro Language Enum
export const macroLanguageEnum = pgEnum("macro_language", ["python", "r", "javascript"]);

// Macros Table - only stores metadata, actual code files are handled by Databricks
export const macros = pgTable(
  "macros",
  {
    revision: rowRevision("revision")
      .default(sql`1`)
      .notNull(),
    id: uuid("id").primaryKey().defaultRandom(),
    name: varchar("name", { length: 255 }).notNull().unique(),
    filename: varchar("filename", { length: 255 }).notNull().unique(),
    description: text("description"),
    language: macroLanguageEnum("language").notNull(),
    code: text("code").notNull(), // Base64 encoded content of the macro code
    sortOrder: integer("sort_order"),
    createdBy: uuid("created_by")
      .references(() => users.id)
      .notNull(),
    // Source macro this was forked from; null for originals.
    forkedFrom: uuid("forked_from").references((): AnyPgColumn => macros.id, {
      onDelete: "set null",
    }),
    organizationId: uuid("organization_id").references(() => organizations.id, {
      onDelete: "restrict",
    }),
    visibility: visibilityEnum("visibility").default("public").notNull(),
    ...timestamps,
    // Weighted full-text search vector: name (A) + description (B). The `language` enum is matched at
    // query time (enum->text casts are not immutable, so they can't live in a generated column).
    searchVector: tsvector("search_vector").generatedAlwaysAs(
      (): SQL =>
        sql`setweight(to_tsvector('english', coalesce(${macros.name}, '')), 'A') || setweight(to_tsvector('english', coalesce(${macros.description}, '')), 'B')`,
    ),
  },
  (t) => [index("macros_organization_id_idx").on(t.organizationId)],
);

// Protocol-Macro Compatibility (many-to-many)
export const protocolMacros = pgTable(
  "protocol_macros",
  {
    protocolId: uuid("protocol_id")
      .references(() => protocols.id, { onDelete: "cascade" })
      .notNull(),
    macroId: uuid("macro_id")
      .references(() => macros.id, { onDelete: "cascade" })
      .notNull(),
    addedAt: timestamp("added_at")
      .default(sql`(now() AT TIME ZONE 'UTC')`)
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.protocolId, table.macroId] }),
    index("protocol_macros_macro_id_idx").on(table.macroId),
  ],
);

// Flows Table - stores a single graph JSON per experiment (1:1)
export const flows = pgTable("flows", {
  revision: rowRevision("revision")
    .default(sql`1`)
    .notNull(),
  id: uuid("id").primaryKey().defaultRandom(),
  experimentId: uuid("experiment_id")
    .notNull()
    .references(() => experiments.id, { onDelete: "cascade" })
    .unique(),
  graph: jsonb("graph").notNull(),
  ...timestamps,
});

// Experiment Locations Table - stores locations directly tied to experiments
export const experimentLocations = pgTable("experiment_locations", {
  id: uuid("id").primaryKey().defaultRandom(),
  experimentId: uuid("experiment_id")
    .references(() => experiments.id, { onDelete: "cascade" })
    .notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  latitude: decimal("latitude", { precision: 10, scale: 8 }).notNull(),
  longitude: decimal("longitude", { precision: 11, scale: 8 }).notNull(),
  country: varchar("country", { length: 100 }),
  region: varchar("region", { length: 100 }),
  municipality: varchar("municipality", { length: 100 }),
  postalCode: varchar("postal_code", { length: 20 }),
  addressLabel: text("address_label"),
  ...timestamps,
});

export const annotationTypeEnum = pgEnum("annotation_type", ["comment", "flag"]);
export const annotationFlagTypeEnum = pgEnum("annotation_flag_type", ["outlier", "needs_review"]);

// Researchers' comments and flags on rows of an experiment's data tables.
export const experimentAnnotations = pgTable(
  "experiment_annotations",
  {
    // Set by the backend, so annotations moved from the lakehouse keep theirs.
    id: uuid("id").primaryKey(),
    experimentId: uuid("experiment_id")
      .notNull()
      .references(() => experiments.id, { onDelete: "cascade" }),
    // `raw_data`, a macro's id or an upload table's id.
    tableName: varchar("table_name", { length: 64 }).notNull(),
    rowId: varchar("row_id", { length: 64 }).notNull(),
    type: annotationTypeEnum("type").notNull(),
    contentText: text("content_text"),
    flagType: annotationFlagTypeEnum("flag_type"),
    // No foreign key: an annotation outlives its author's account, as the data rows do.
    createdBy: uuid("created_by").notNull(),
    ...timestamps,
  },
  (table) => [
    index("experiment_annotations_row_idx").on(table.experimentId, table.tableName, table.rowId),
  ],
);

// Researchers' custom metadata sheets, one document per uploaded sheet.
export const experimentMetadataSheets = pgTable(
  "experiment_metadata_sheets",
  {
    // Set by the backend, so sheets moved from the lakehouse keep theirs.
    id: uuid("id").primaryKey(),
    experimentId: uuid("experiment_id")
      .notNull()
      .references(() => experiments.id, { onDelete: "cascade" }),
    metadata: postgresJsJsonb("metadata").$type<Record<string, unknown>>().notNull(),
    // No foreign key: a sheet outlives its author's account, as the data rows do.
    createdBy: uuid("created_by").notNull(),
    ...timestamps,
  },
  (table) => [index("experiment_metadata_sheets_experiment_idx").on(table.experimentId)],
);

export const experimentDataRecordTypeEnum = pgEnum("experiment_data_record_type", [
  "annotation",
  "metadata_sheet",
  "contributor",
  "device",
]);
export const experimentDataDestinationEnum = pgEnum("experiment_data_destination", ["lakehouse"]);

// Records whose current state is still owed to a copy elsewhere: an experiment's annotations and
// metadata sheets, and the contributors and devices its rows name. A row is deleted once the copy
// has it.
export const experimentDataOutbox = pgTable(
  "experiment_data_outbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    recordType: experimentDataRecordTypeEnum("record_type").notNull(),
    // No foreign key: once the record is deleted, its row still has to carry the delete.
    recordId: uuid("record_id").notNull(),
    // Null for a contributor or a device, which no one experiment owns.
    experimentId: uuid("experiment_id"),
    destination: experimentDataDestinationEnum("destination").notNull(),
    attempts: integer("attempts").default(0).notNull(),
    nextAttemptAt: timestamp("next_attempt_at")
      .default(sql`(now() AT TIME ZONE 'UTC')`)
      .notNull(),
    // Set while a worker applies the row.
    claimedAt: timestamp("claimed_at"),
    lastError: text("last_error"),
    ...timestamps,
  },
  (table) => [
    check(
      "experiment_data_outbox_experiment_check",
      sql`(${table.experimentId} IS NOT NULL) = (${table.recordType} IN ('annotation', 'metadata_sheet'))`,
    ),
    // A change made while the record's row waits joins that row.
    uniqueIndex("experiment_data_outbox_waiting_uniq")
      .on(table.recordType, table.recordId, table.destination)
      .where(sql`${table.claimedAt} IS NULL`),
    index("experiment_data_outbox_due_idx").on(table.nextAttemptAt),
  ],
);

// Chart family enum for visualizations
export const chartFamilyEnum = pgEnum("chart_family", ["basic", "scientific", "3d", "statistical"]);

// Chart type enum for basic charts (extendable)
export const chartTypeEnum = pgEnum("chart_type", [
  "line",
  "scatter",
  "bar",
  "pie",
  "area",
  "dot-plot",
  "bubble",
  "lollipop",
  // Statistical charts
  "box-plot",
  "histogram",
  "violin-plot",
  "density-plot",
  "ridge-plot",
  "histogram-2d",
  "density-plot-2d",
  "spc-control-chart",
  // Scientific charts
  "heatmap",
  "contour",
  "carpet",
  "ternary",
  "parallel-coordinates",
  "wind-rose",
  "radar",
  "polar",
  "correlation-matrix",
  "alluvial",
  "trace",
]);

// Experiment Visualizations Table - stores chart configurations for experiments
export const experimentVisualizations = pgTable(
  "experiment_visualizations",
  {
    revision: rowRevision("revision")
      .default(sql`1`)
      .notNull(),
    id: uuid("id").primaryKey().defaultRandom(),
    name: varchar("name", { length: 255 }).notNull(),
    description: text("description"),
    experimentId: uuid("experiment_id")
      .notNull()
      .references(() => experiments.id, { onDelete: "cascade" }),
    chartFamily: chartFamilyEnum("chart_family").notNull(),
    chartType: chartTypeEnum("chart_type").notNull(),
    // Configuration stored as JSONB for flexibility
    config: jsonb("config").notNull(),
    // Data source configuration - which tables and columns to use
    dataConfig: jsonb("data_config").notNull(),
    createdBy: uuid("created_by")
      .references(() => users.id)
      .notNull(),
    ...timestamps,
    searchVector: tsvector("search_vector").generatedAlwaysAs(
      (): SQL => sql`setweight(to_tsvector('english', ${experimentVisualizations.name}), 'A')`,
    ),
  },
  (table) => [index("experiment_visualizations_experiment_id_idx").on(table.experimentId)],
);

export const workbooks = pgTable(
  "workbooks",
  {
    revision: rowRevision("revision")
      .default(sql`1`)
      .notNull(),
    id: uuid("id").primaryKey().defaultRandom(),
    name: varchar("name", { length: 255 }).notNull(),
    description: text("description"),
    cells: jsonb("cells").notNull().default([]),
    metadata: jsonb("metadata").notNull().default({}),
    createdBy: uuid("created_by")
      .references(() => users.id)
      .notNull(),
    // Source workbook this was duplicated from; null for originals.
    forkedFrom: uuid("forked_from").references((): AnyPgColumn => workbooks.id, {
      onDelete: "set null",
    }),
    organizationId: uuid("organization_id").references(() => organizations.id, {
      onDelete: "restrict",
    }),
    visibility: visibilityEnum("visibility").default("public").notNull(),
    ...timestamps,
    // Cell text is capped so a large paste cannot exceed Postgres' 1 MB tsvector limit.
    searchVector: tsvector("search_vector").generatedAlwaysAs(
      (): SQL =>
        sql`setweight(to_tsvector('english', coalesce(${workbooks.name}, '')), 'A') || setweight(to_tsvector('english', coalesce(${workbooks.description}, '')), 'B') || setweight(to_tsvector('english', left(regexp_replace((jsonb_path_query_array(${workbooks.cells}, '$[*] ? (@.type == "markdown").content') || jsonb_path_query_array(${workbooks.cells}, '$[*] ? (@.type == "question").question.text'))::text, '\\\\[nrtbf]', ' ', 'g'), 100000)), 'C')`,
    ),
  },
  (table) => [
    index("workbooks_created_by_idx").on(table.createdBy),
    index("workbooks_organization_id_idx").on(table.organizationId),
  ],
);

// Immutable cell snapshots; published when a workbook is attached to an experiment.
export const workbookVersions = pgTable(
  "workbook_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workbookId: uuid("workbook_id")
      .notNull()
      .references(() => workbooks.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    cells: jsonb("cells").notNull(),
    metadata: jsonb("metadata").notNull().default({}),
    entitySnapshots: jsonb("entity_snapshots").notNull().default({ protocols: {}, macros: {} }),
    ...timestamps,
    createdBy: uuid("created_by")
      .references(() => users.id)
      .notNull(),
  },
  (table) => [
    unique("workbook_versions_workbook_version_uniq").on(table.workbookId, table.version),
    index("workbook_versions_workbook_id_idx").on(table.workbookId),
  ],
);

// Resource grant scope + grantee enums (Phase 2 authorization substrate).
// "device" is reserved now so wiring sensors later needs no ALTER TYPE.
export const resourceTypeEnum = pgEnum("resource_type", [
  "experiment",
  "macro",
  "protocol",
  "workbook",
  "device",
  "device_group",
  "calibration_definition",
]);
export const granteeTypeEnum = pgEnum("grantee_type", ["user", "organization", "team"]);

// Resource Grants: polymorphic per-resource sharing that generalizes
// experiment_members to every resource type. A resource can be granted to a
// single user, an organization, or a team. FK on the polymorphic ids is enforced
// in the app layer since the referenced table varies by type.
export const resourceGrants = pgTable(
  "resource_grants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    resourceType: resourceTypeEnum("resource_type").notNull(),
    resourceId: uuid("resource_id").notNull(),
    granteeType: granteeTypeEnum("grantee_type").notNull(),
    granteeId: uuid("grantee_id").notNull(),
    // 'owner'/'admin' confer full control, 'viewer' read plus contributing data on an
    // experiment. Narrowed to that set by `GrantRole` on the write helpers.
    role: text("role").default("viewer").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("resource_grants_unique").on(
      t.resourceType,
      t.resourceId,
      t.granteeType,
      t.granteeId,
    ),
    index("resource_grants_resource_idx").on(t.resourceType, t.resourceId),
    index("resource_grants_grantee_idx").on(t.granteeType, t.granteeId),
  ],
);

// When a user last opened a resource, one row per user and resource. Written for
// every open, so reads decide which of them still matter to the user.
export const resourceVisits = pgTable(
  "resource_visits",
  {
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    resourceType: resourceTypeEnum("resource_type").notNull(),
    // Polymorphic like resource_grants, so the id carries no FK.
    resourceId: uuid("resource_id").notNull(),
    visitedAt: timestamp("visited_at")
      .default(sql`(now() AT TIME ZONE 'UTC')`)
      .notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.resourceType, t.resourceId] }),
    index("resource_visits_user_visited_idx").on(t.userId, t.visitedAt.desc()),
  ],
);

export const experimentDashboards = pgTable(
  "experiment_dashboards",
  {
    revision: rowRevision("revision")
      .default(sql`1`)
      .notNull(),
    id: uuid("id").primaryKey().defaultRandom(),
    experimentId: uuid("experiment_id")
      .notNull()
      .references(() => experiments.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 255 }).notNull(),
    description: text("description"),
    layout: jsonb("layout")
      .notNull()
      .default(sql`'{"columns":12,"rowHeight":80,"gap":16}'::jsonb`),
    widgets: jsonb("widgets")
      .notNull()
      .default(sql`'[]'::jsonb`),
    createdBy: uuid("created_by")
      .references(() => users.id)
      .notNull(),
    ...timestamps,
    searchVector: tsvector("search_vector").generatedAlwaysAs(
      (): SQL => sql`setweight(to_tsvector('english', ${experimentDashboards.name}), 'A')`,
    ),
  },
  (t) => [index("experiment_dashboards_experiment_id_idx").on(t.experimentId)],
);

// Setup progress, not connectivity. "active" is never shown as a word: the
// badge reads it with the device's binding count as Provisioned or Onboarded.
export const deviceStatusEnum = pgEnum("device_status", [
  "registered",
  "active",
  "revoked",
  "retired",
]);

export const iotDevices = pgTable(
  "iot_devices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    thingName: text("thing_name").notNull().unique(),
    thingArn: text("thing_arn").notNull(),
    serialNumber: text("serial_number").notNull().unique(),
    name: varchar("name", { length: 255 }),
    deviceType: sensorFamilyEnum("device_type").notNull(),
    status: deviceStatusEnum("status").default("registered").notNull(),
    certificateId: text("certificate_id"),
    certificateArn: text("certificate_arn"),
    // Org-scoped access control. RESTRICT (not cascade, unlike other resources):
    // a device owns a live AWS IoT Thing + certificate, so deleting its org must
    // not silently orphan those — devices must first be removed via
    // DeleteIotDeviceUseCase (which tears down the AWS resources).
    organizationId: uuid("organization_id").references(() => organizations.id, {
      onDelete: "restrict",
    }),
    // Devices are owner-private by default (not a public catalog like macros).
    visibility: visibilityEnum("visibility").default("private").notNull(),
    createdBy: uuid("created_by")
      .references(() => users.id)
      .notNull(),
    ...timestamps,
    searchVector: tsvector("search_vector").generatedAlwaysAs(
      (): SQL =>
        sql`setweight(to_tsvector('english', coalesce(${iotDevices.name}, '')), 'A') || setweight(to_tsvector('english', ${iotDevices.serialNumber}), 'B')`,
    ),
  },
  (t) => [
    index("iot_devices_created_by_idx").on(t.createdBy),
    index("iot_devices_organization_id_idx").on(t.organizationId),
  ],
);

// Experiment <-> Device binding (Associative Table). A device serves several
// experiments; what it runs is each experiment's pinned workbook version, so
// nothing about the procedure is stored on the binding.
export const experimentDevices = pgTable(
  "experiment_devices",
  {
    experimentId: uuid("experiment_id")
      .references(() => experiments.id, { onDelete: "cascade" })
      .notNull(),
    deviceId: uuid("device_id")
      .references(() => iotDevices.id, { onDelete: "cascade" })
      .notNull(),
    addedBy: uuid("added_by")
      .references(() => users.id)
      .notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.experimentId, t.deviceId] }),
    index("experiment_devices_device_idx").on(t.deviceId),
  ],
);

// Device groups: user-defined organization of devices. Platform-native only:
// no AWS thing-group mirroring, the thing-group quota stays reserved for the
// parked broker-enforcement design.
export const deviceGroups = pgTable(
  "device_groups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: varchar("name", { length: 255 }).notNull(),
    description: text("description"),
    // RESTRICT like every other org-owned resource: deleting an organization is
    // refused while it still owns work, rather than taking the group with it.
    organizationId: uuid("organization_id").references(() => organizations.id, {
      onDelete: "restrict",
    }),
    visibility: visibilityEnum("visibility").default("private").notNull(),
    createdBy: uuid("created_by")
      .references(() => users.id)
      .notNull(),
    ...timestamps,
  },
  (t) => [
    index("device_groups_created_by_idx").on(t.createdBy),
    index("device_groups_organization_id_idx").on(t.organizationId),
  ],
);

export const deviceGroupMembers = pgTable(
  "device_group_members",
  {
    groupId: uuid("group_id")
      .references(() => deviceGroups.id, { onDelete: "cascade" })
      .notNull(),
    deviceId: uuid("device_id")
      .references(() => iotDevices.id, { onDelete: "cascade" })
      .notNull(),
    addedBy: uuid("added_by")
      .references(() => users.id)
      .notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.deviceId] }),
    index("device_group_members_device_idx").on(t.deviceId),
  ],
);

export const calibrationInputSourceEnum = pgEnum("calibration_input_source", [
  "bench_wizard", // captured by the platform wizard, script executed by the platform
  "external_bench", // blocks computed by a bench tool and submitted
]);

// "computed", not "fit_ok": some calibrations pass blocks through with no fitting.
export const calibrationRunStatusEnum = pgEnum("calibration_run_status", [
  "running", // script invoke in flight
  "computed", // blocks produced and schema-validated, awaiting review
  "compute_failed", // script or validation failure; traceback and QC reasons kept
  "error", // infrastructure failure (invoke failed, function timed out)
  "approved", // reviewed; the applied row exists in device_calibrations
  "rejected", // reviewed and declined; terminal, diagnostics kept
]);

// A name is a label like a protocol's, not a key. `version` is inert at 1 until versioning is designed.
export const calibrationDefinitions = pgTable(
  "calibration_definitions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    family: sensorFamilyEnum("family").notNull(),
    name: varchar("name", { length: 255 }).notNull(),
    description: text("description"),
    version: integer("version").notNull().default(1),
    captureProcedure: jsonb("capture_procedure").notNull(),
    script: text("script").notNull(),
    outputSchema: jsonb("output_schema").notNull(),
    // Runs on older firmware are refused.
    minFirmwareVersion: varchar("min_firmware_version", { length: 32 }),
    organizationId: uuid("organization_id").references(() => organizations.id, {
      onDelete: "restrict",
    }),
    visibility: visibilityEnum("visibility").default("public").notNull(),
    createdBy: uuid("created_by")
      .references(() => users.id)
      .notNull(),
    searchVector: tsvector("search_vector").generatedAlwaysAs(
      (): SQL =>
        sql`setweight(to_tsvector('english', coalesce(${calibrationDefinitions.name}, '')), 'A') || setweight(to_tsvector('english', coalesce(${calibrationDefinitions.description}, '')), 'B')`,
    ),
    ...timestamps,
  },
  (t) => [
    index("calibration_definitions_family_idx").on(t.family),
    index("calibration_definitions_organization_id_idx").on(t.organizationId),
    index("calibration_definitions_created_by_idx").on(t.createdBy),
  ],
);

// RESTRICT on the definition: runs are the audit trail of what produced a coefficient.
export const calibrationRuns = pgTable(
  "calibration_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    definitionId: uuid("definition_id")
      .references(() => calibrationDefinitions.id, { onDelete: "restrict" })
      .notNull(),
    deviceId: uuid("device_id")
      .references(() => iotDevices.id, { onDelete: "cascade" })
      .notNull(),
    requestedBy: uuid("requested_by")
      .references(() => users.id)
      .notNull(),
    inputSource: calibrationInputSourceEnum("input_source").notNull(),
    status: calibrationRunStatusEnum("status").default("running").notNull(),
    payload: jsonb("payload"),
    payloadS3Key: varchar("payload_s3_key", { length: 512 }),
    params: jsonb("params"),
    blocks: jsonb("blocks"),
    // Optional steps the bench could not run, and why; a missing series is otherwise mute.
    skippedSeries: jsonb("skipped_series"),
    preInfo: jsonb("pre_info"),
    postInfo: jsonb("post_info"),
    firmwareVersion: varchar("firmware_version", { length: 64 }),
    errorMessage: text("error_message"),
    reviewedBy: uuid("reviewed_by").references(() => users.id),
    reviewedAt: timestamp("reviewed_at"),
    finishedAt: timestamp("finished_at"),
    ...timestamps,
  },
  (t) => [
    index("calibration_runs_device_id_idx").on(t.deviceId),
    index("calibration_runs_definition_id_idx").on(t.definitionId),
    index("calibration_runs_status_idx").on(t.status),
  ],
);

// Approving supersedes the previous active row rather than mutating it; readings join to the row active at measurement time.
export const deviceCalibrations = pgTable(
  "device_calibrations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deviceId: uuid("device_id")
      .references(() => iotDevices.id, { onDelete: "cascade" })
      .notNull(),
    runId: uuid("run_id")
      .references(() => calibrationRuns.id, { onDelete: "cascade" })
      .notNull(),
    // Only the run's computed blocks; rejected and skipped ones stay on the run.
    blocks: jsonb("blocks").notNull(),
    approvedBy: uuid("approved_by")
      .references(() => users.id)
      .notNull(),
    validFrom: timestamp("valid_from")
      .default(sql`(now() AT TIME ZONE 'UTC')`)
      .notNull(),
    supersededAt: timestamp("superseded_at"),
    writtenToDeviceAt: timestamp("written_to_device_at"),
    // One verdict per block: a session can confirm one gain and fail another,
    // and a block that failed part way through stays partly written.
    writeResults: jsonb("write_results"),
    // What the procedure's verify phase read after the write, in the run payload's shape.
    verification: jsonb("verification"),
    ...timestamps,
  },
  (t) => [
    // One active calibration per device, enforced where it cannot race.
    uniqueIndex("device_calibrations_active_uniq")
      .on(t.deviceId)
      .where(sql`${t.supersededAt} IS NULL`),
    index("device_calibrations_run_id_idx").on(t.runId),
  ],
);

export const agentWrites = pgTable(
  "agent_writes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    clientId: text("client_id").notNull(),
    clientName: text("client_name").notNull(),
    operation: text("operation").notNull(),
    outcome: text("outcome", { enum: ["pending", "succeeded", "failed", "partial"] })
      .default("pending")
      .notNull(),
    requestId: text("request_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .default(sql`statement_timestamp()`)
      .notNull(),
  },
  (t) => [
    check(
      "agent_writes_outcome",
      sql`${t.outcome} IN ('pending', 'failed', 'succeeded', 'partial')`,
    ),
    index("agent_writes_by_client").on(t.userId, t.clientId, t.createdAt, t.id),
    index("agent_writes_retention").on(t.createdAt),
  ],
);

export const agentCreateRequests = pgTable(
  "agent_create_requests",
  {
    userId: uuid("user_id").notNull(),
    clientId: text("client_id").notNull(),
    operation: text("operation").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    writeId: uuid("write_id")
      .notNull()
      .references(() => agentWrites.id, { onDelete: "cascade" }),
    requestHash: text("request_hash").notNull(),
  },
  (t) => [
    primaryKey({
      name: "agent_create_request_key",
      columns: [t.userId, t.clientId, t.operation, t.idempotencyKey],
    }),
    unique("agent_create_requests_write").on(t.writeId),
  ],
);

const isOneOf = (column: AnyPgColumn, values: readonly string[]) =>
  sql`${column} IN (${sql.raw(values.map((value) => `'${value}'`).join(", "))})`;

const assistantFeedbackAnswers = ["yes", "no", "dismissed"] as const;
// The page a question is about.
const assistantPageTypes = ["experiment", "protocol", "macro", "workbook", "dashboard"] as const;
const assistantTurnStates = ["running", "succeeded", "stopped", "failed"] as const;
const assistantFailureReasons = [
  "provider_error",
  "provider_refused",
  "time_limit",
  "interrupted",
  "answer_too_long",
] as const;

const assistantUsage = {
  // Includes the cached ones.
  inputTokens: integer("input_tokens").default(0).notNull(),
  cachedInputTokens: integer("cached_input_tokens").default(0).notNull(),
  outputTokens: integer("output_tokens").default(0).notNull(),
  // Millionths of a US dollar.
  costMicroUsd: integer("cost_micro_usd").default(0).notNull(),
};

// Closing an account keeps the user row, so the closure deletes these rows itself.
export const assistantThreads = pgTable(
  "assistant_threads",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 120 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }).defaultNow().notNull(),
    feedback: text("feedback", { enum: assistantFeedbackAnswers }),
    feedbackImprovement: varchar("feedback_improvement", { length: 1000 }),
    feedbackAt: timestamp("feedback_at", { withTimezone: true }),
  },
  (t) => [
    index("assistant_threads_by_last_use").on(t.userId, t.lastUsedAt, t.id),
    check("assistant_threads_feedback", isOneOf(t.feedback, assistantFeedbackAnswers)),
    check(
      "assistant_threads_feedback_at",
      sql`(${t.feedback} IS NULL) = (${t.feedbackAt} IS NULL)`,
    ),
    check(
      "assistant_threads_feedback_improvement",
      sql`${t.feedbackImprovement} IS NULL OR (${t.feedback} IS NOT NULL AND ${t.feedback} <> 'dismissed')`,
    ),
  ],
);

export const assistantTurns = pgTable(
  "assistant_turns",
  {
    id: uuid("id").primaryKey(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => assistantThreads.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    question: text("question").notNull(),
    pageType: text("page_type", { enum: assistantPageTypes }),
    pageId: uuid("page_id"),
    state: text("state", { enum: assistantTurnStates }).default("running").notNull(),
    failureReason: text("failure_reason", { enum: assistantFailureReasons }),
    // The ordered parts that zAssistantAnswer in @repo/api describes.
    answer: jsonb("answer").default([]).notNull(),
    model: text("model").notNull(),
    effort: text("effort").notNull(),
    // Null for a turn from before the instructions had versions.
    instructionsVersion: integer("instructions_version"),
    // Only the holder of the lease may write to a running turn. Past its end anyone may close it.
    leaseId: uuid("lease_id"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    ...assistantUsage,
    isUsageEstimated: boolean("is_usage_estimated").default(true).notNull(),
    // The question counts, and its use is charged, on the UTC day of this moment.
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    unique("assistant_turns_position").on(t.threadId, t.position),
    check("assistant_turns_state", isOneOf(t.state, assistantTurnStates)),
    check("assistant_turns_failure_reason", isOneOf(t.failureReason, assistantFailureReasons)),
    uniqueIndex("assistant_turns_one_running")
      .on(t.threadId)
      .where(sql`state = 'running'`),
    index("assistant_turns_by_finish").on(t.finishedAt),
    check(
      "assistant_turns_page",
      sql`num_nonnulls(${t.pageType}, ${t.pageId}) IN (0, 2) AND ${isOneOf(t.pageType, assistantPageTypes)}`,
    ),
    check(
      "assistant_turns_failed_with_reason",
      sql`(${t.state} = 'failed') = (${t.failureReason} IS NOT NULL)`,
    ),
    check("assistant_turns_finished_at", sql`(${t.state} = 'running') = (${t.finishedAt} IS NULL)`),
    check(
      "assistant_turns_lease",
      sql`num_nonnulls(${t.leaseId}, ${t.leaseExpiresAt}) = CASE WHEN ${t.state} = 'running' THEN 2 ELSE 0 END`,
    ),
  ],
);

// What a turn produced, in order, for anyone following it. Removed a day after the turn ends.
export const assistantTurnEvents = pgTable(
  "assistant_turn_events",
  {
    turnId: uuid("turn_id")
      .notNull()
      .references(() => assistantTurns.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    // One zAssistantLogEvent of @repo/api.
    event: jsonb("event").notNull(),
  },
  (t) => [primaryKey({ name: "assistant_turn_events_key", columns: [t.turnId, t.position] })],
);

// Without these a late repeat of a send would start a deleted thread again. Removed after a day.
export const assistantDeletedThreads = pgTable("assistant_deleted_threads", {
  threadId: uuid("thread_id").primaryKey(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }).defaultNow().notNull(),
});

// Kept apart from the turns, so deleting a thread gives no questions back.
export const assistantUsageDays = pgTable(
  "assistant_usage_days",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // In UTC.
    day: date("day").notNull(),
    questions: integer("questions").notNull(),
    ...assistantUsage,
  },
  (t) => [primaryKey({ name: "assistant_usage_days_key", columns: [t.userId, t.day] })],
);

const assistantChangeStates = [
  "waiting",
  "rejected",
  "expired",
  "running",
  "done",
  "partial",
  "failed",
  "unknown",
  "undone",
] as const;
const assistantChangeProblems = ["changed_since", "no_access", "refused", "asked_again"] as const;
const assistantStopReasons = [
  "not_asked",
  "other_item",
  "other_value",
  "more_than_asked",
  "unclear",
  "unchecked",
] as const;

// Every change the assistant made or proposed. The id is also the idempotency key of its write, which
// leads through agent_create_requests to what became of it.
export const assistantChanges = pgTable(
  "assistant_changes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    turnId: uuid("turn_id")
      .notNull()
      .references(() => assistantTurns.id, { onDelete: "cascade" }),
    // Which of the turn's tool calls asked for it.
    call: integer("call").notNull(),
    operation: text("operation").notNull(),
    // Null for something new, until it exists.
    itemType: text("item_type"),
    itemId: uuid("item_id"),
    itemTitle: text("item_title"),
    input: jsonb("input").$type<Record<string, unknown>>().notNull(),
    inputDigest: text("input_digest").notNull(),
    state: text("state", { enum: assistantChangeStates }).notNull(),
    problem: text("problem", { enum: assistantChangeProblems }),
    // What the check before the change found, when that is why it waits.
    stopReason: text("stop_reason", { enum: assistantStopReasons }),
    stopSentence: text("stop_sentence"),
    // The values an undo writes back, by the name of the field.
    before: jsonb("before").$type<Record<string, unknown>>(),
    revisionBefore: rowRevision("revision_before"),
    revisionAfter: rowRevision("revision_after"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    unique("assistant_changes_call").on(t.turnId, t.call),
    index("assistant_changes_by_item").on(t.itemId),
    index("assistant_changes_waiting")
      .on(t.turnId)
      .where(sql`${t.state} = 'waiting'`),
    check("assistant_changes_state", isOneOf(t.state, assistantChangeStates)),
    check("assistant_changes_stop_reason", isOneOf(t.stopReason, assistantStopReasons)),
    check("assistant_changes_problem", isOneOf(t.problem, assistantChangeProblems)),
  ],
);

// No row means every setting is at its default.
export const assistantPreferences = pgTable("assistant_preferences", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  allowChanges: boolean("allow_changes").default(true).notNull(),
  // An answer to a question from before this moment may save no memory any more. Otherwise it could
  // bring back what the researcher has just deleted.
  memoryDeletedAt: timestamp("memory_deleted_at", { withTimezone: true }),
});

const assistantMemoryKinds = ["preference", "correction", "habit"] as const;

// What a researcher told the assistant about how they work, in their own words.
export const assistantMemories = pgTable(
  "assistant_memories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: assistantMemoryKinds }).notNull(),
    text: varchar("text", { length: 300 }).notNull(),
    // Where it was said, for as long as that thread exists.
    threadId: uuid("thread_id").references(() => assistantThreads.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("assistant_memories_by_user").on(t.userId, t.createdAt),
    index("assistant_memories_by_thread").on(t.threadId),
    check("assistant_memories_kind", isOneOf(t.kind, assistantMemoryKinds)),
  ],
);

export interface LibraryCitation {
  authors: string[];
  year: number;
  doi: string;
  licence: string;
  licenceUrl: string;
}

const libraryKinds = ["docs", "paper"] as const;

/** Docs pages and approved papers the assistant may quote. No researcher content belongs here. */
export const libraryDocuments = pgTable(
  "library_documents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    kind: text("kind", { enum: libraryKinds }).notNull(),
    // The path of a docs page, or the PMC id of a paper.
    key: text("key").notNull(),
    title: text("title").notNull(),
    url: text("url").notNull(),
    citation: jsonb("citation").$type<LibraryCitation>(),
    digest: text("digest").notNull(),
    embeddingModel: text("embedding_model").notNull(),
    syncedAt: timestamp("synced_at", { withTimezone: true })
      .default(sql`now()`)
      .notNull(),
  },
  (t) => [
    unique("library_documents_key").on(t.kind, t.key),
    check("library_documents_kind", isOneOf(t.kind, libraryKinds)),
    check("library_documents_citation", sql`(${t.kind} = 'paper') = (${t.citation} IS NOT NULL)`),
  ],
);

// No vector index: about 6,000 rows are expected, and comparing them all is exact and fast.
export const libraryPassages = pgTable(
  "library_passages",
  {
    documentId: uuid("document_id")
      .notNull()
      .references(() => libraryDocuments.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    heading: text("heading"),
    link: text("link").notNull(),
    text: text("text").notNull(),
    embedding: vector("embedding", { dimensions: 1024 }).notNull(),
    searchVector: tsvector("search_vector")
      .generatedAlwaysAs(
        (): SQL =>
          sql`setweight(to_tsvector('english', coalesce(${libraryPassages.heading}, '')), 'B') || setweight(to_tsvector('english', ${libraryPassages.text}), 'C')`,
      )
      .notNull(),
  },
  (t) => [primaryKey({ columns: [t.documentId, t.position] })],
);
