/**
 * Test data factories for creating realistic test objects.
 *
 * Each factory returns a valid default object. Pass partial overrides
 * to customise specific fields:
 *
 * @example
 * ```ts
 * const exp = createExperiment({ name: "My test", status: "archived" });
 * ```
 */
import type { EditableProfile } from "~/components/account-settings/profile-information-card";
import type { PickerRow } from "~/components/people/picking/picking-rule";
import type { useAccountInfo } from "~/hooks/auth/useAccountInfo/useAccountInfo";
import type { useLinkedAccounts } from "~/hooks/auth/useLinkedAccounts/useLinkedAccounts";
import type { usePasskeys } from "~/hooks/auth/usePasskeys/usePasskeys";

import type { ResourceCapabilities } from "@repo/api/domains/authorization/capabilities.schema";
import type {
  ExperimentDashboardLayout,
  ExperimentDashboardWidget,
  ExperimentDashboard,
  ExperimentFilterWidget,
  ExperimentRichTextWidget,
  ExperimentTableWidget,
  ExperimentVisualizationWidget,
} from "@repo/api/domains/experiment/dashboards/experiment-dashboards.schema";
import type {
  ExperimentDataResponse,
  ExperimentTableMetadata,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import type { ExperimentDeviceEntry } from "@repo/api/domains/experiment/devices/experiment-devices.schema";
import type {
  Experiment,
  ExperimentAccess,
  ExperimentExportRecord,
  ExperimentFlowGraph,
  ExperimentListItem,
  ExperimentUploadRecord,
  RelatedHomeExperiment,
} from "@repo/api/domains/experiment/experiment.schema";
import type { ExperimentFlow } from "@repo/api/domains/experiment/flows/experiment-flows.schema";
import type {
  ExperimentLocation,
  ExperimentPlaceSearchResult,
} from "@repo/api/domains/experiment/locations/experiment-locations.schema";
import type { ExperimentTransferRequest } from "@repo/api/domains/experiment/transfer-requests/experiment-transfer-requests.schema";
import type { ExperimentVisualization } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import type { BenchInstrumentDeclaration } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";
import type {
  ActiveCalibrationBlock,
  ActiveDeviceCalibration,
  CalibrationDefinition,
  CalibrationDefinitionDetail,
  CalibrationDefinitionRun,
  CalibrationDefinitionRunChart,
  CalibrationDefinitionRunPage,
  CalibrationDefinitionRunPoint,
  CalibrationDefinitionSummary,
  CalibrationDefinitionVersion,
  CalibrationDefinitionVersionSummary,
  CalibrationRun,
  CalibrationRunDetail,
  DeviceCalibration,
  ProvenFirmwareRange,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type {
  CredentialsAction,
  FlashAction,
} from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import type {
  IotDeviceGroupDetail,
  IotDeviceGroupListItem,
  IotDeviceGroupMember,
  IotDeviceGroupMemberHealth,
} from "@repo/api/domains/iot/device-group/iot-device-group.schema";
import type { FirmwareRelease } from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import type { IotDeviceDetail, IotDeviceWithConnectivity } from "@repo/api/domains/iot/iot.schema";
import type { Macro, MacroDetail, MacroProtocolEntry } from "@repo/api/domains/macro/macro.schema";
import type { OrganizationJoinRequest } from "@repo/api/domains/organization/join-requests/organization-join-requests.schema";
import type {
  MyOrganization,
  OrganizationDirectoryEntry,
  OrganizationMember,
  OrganizationProfile,
  OrganizationResource,
  OrganizationTeam,
  OrganizationTeamGrant,
  RorOrganization,
} from "@repo/api/domains/organization/organization.schema";
import type {
  Protocol,
  ProtocolDetail,
  ProtocolMacroEntry,
} from "@repo/api/domains/protocol/protocol.schema";
import type { SearchResult } from "@repo/api/domains/search/search.schema";
import type {
  GranteeUserDto,
  ResourceGrantDto,
  ResourceOwnerDto,
} from "@repo/api/domains/sharing/sharing.schema";
import type {
  OrcidImportPreview,
  OrcidImportRecord,
} from "@repo/api/domains/user/orcid-import.schema";
import type {
  Invitation,
  UserProfileResponse,
  UserSearchResult,
} from "@repo/api/domains/user/user.schema";
import type { RecentlyOpenedResource } from "@repo/api/domains/visit/visit.schema";
import type {
  BranchCell,
  CommandCell,
  MacroCell,
  MarkdownCell,
  OutputCell,
  ProtocolCell,
  QuestionCell,
  RunTiming,
} from "@repo/api/domains/workbook/workbook-cells.schema";
import type { WorkbookVersionSummary } from "@repo/api/domains/workbook/workbook-version.schema";
import type { Workbook, WorkbookDetail } from "@repo/api/domains/workbook/workbook.schema";
import type { useSession } from "@repo/auth/client";
import type { Session } from "@repo/auth/types";
import type { ComponentReleaseNoteFieldsFragment } from "@repo/cms/lib/__generated/sdk";
import { MODEL, PROFILE } from "@repo/multispeq-protocol/schedule";

// ── Experiment ──────────────────────────────────────────────────

let experimentSeq = 0;

export function createExperiment(overrides: Partial<ExperimentListItem> = {}): ExperimentListItem {
  experimentSeq++;
  return {
    id: `exp-${experimentSeq}-${crypto.randomUUID().slice(0, 8)}`,
    name: `Experiment ${experimentSeq}`,
    description: `Description for experiment ${experimentSeq}`,
    status: "active",
    visibility: "private",
    createdBy: "user-1",
    createdAt: "2025-01-01T00:00:00.000Z",
    updatedAt: "2025-01-15T00:00:00.000Z",
    embargoUntil: "2025-12-31T23:59:59.999Z",
    anonymizeContributors: false,
    workbookId: null,
    workbookVersionId: null,
    organizationId: null,
    ownerFirstName: "John",
    ownerLastName: "Doe",
    membershipStatus: "none",
    ...overrides,
  };
}

export function createHomeExperiment(
  overrides: Partial<RelatedHomeExperiment> = {},
): RelatedHomeExperiment {
  return { ...createExperiment(), callerRole: "owner", ...overrides };
}

/** Each variant's own fields; the shared ones are filled in. */
type RecentlyOpenedDetail = RecentlyOpenedResource extends infer Row
  ? Row extends RecentlyOpenedResource
    ? Omit<Row, "id" | "name" | "openedAt" | "callerRole">
    : never
  : never;

let recentlyOpenedSeq = 0;

export function createRecentlyOpenedResource(
  resource: RecentlyOpenedDetail &
    Partial<Pick<RecentlyOpenedResource, "id" | "name" | "openedAt" | "callerRole">> = {
    type: "experiment",
    status: "active",
    organizationName: "Plant Physiology Lab",
  },
): RecentlyOpenedResource {
  recentlyOpenedSeq++;
  return {
    id: `00000000-0000-4000-8000-${String(recentlyOpenedSeq).padStart(12, "0")}`,
    name: `Opened ${recentlyOpenedSeq}`,
    openedAt: "2025-01-20T00:00:00.000Z",
    callerRole: "owner",
    ...resource,
  };
}

// ── Transfer Request ────────────────────────────────────────────

let transferSeq = 0;

export function createTransferRequest(
  overrides: Partial<ExperimentTransferRequest> = {},
): ExperimentTransferRequest {
  transferSeq++;
  return {
    requestId: `req-${transferSeq}-${crypto.randomUUID().slice(0, 8)}`,
    userId: "user-1",
    userEmail: "test@example.com",
    sourcePlatform: "photosynq",
    projectIdOld: `old-project-${transferSeq}`,
    projectUrlOld: `https://photosynq.com/projects/old-project-${transferSeq}`,
    status: "pending",
    requestedAt: "2025-01-01T00:00:00.000Z",
    ...overrides,
  };
}

// ── Experiment Access ───────────────────────────────────────────

export function createExperimentAccess(
  overrides: Omit<Partial<ExperimentAccess>, "experiment"> & {
    experiment?: Partial<Experiment>;
  } = {},
): ExperimentAccess {
  const { experiment: experimentOverrides, ...accessOverrides } = overrides;
  return {
    experiment: createExperiment(experimentOverrides),
    hasAccess: true,
    membershipStatus: "none",
    isAdmin: false,
    capabilities: {
      canContribute: false,
      canUpdate: false,
      canManage: false,
      canShare: false,
      canLeave: false,
      canTransfer: false,
    },
    ...accessOverrides,
  };
}

// ── Session / Auth ──────────────────────────────────────────────

type UseSessionResult = ReturnType<typeof useSession>;

/** A whole `useSession` result, so a test sets the fields it cares about without a cast. */
export function createUseSessionResult(
  overrides: Partial<UseSessionResult> = {},
): UseSessionResult {
  return {
    data: null,
    isPending: false,
    isRefetching: false,
    error: null,
    refetch: () => Promise.resolve(),
    ...overrides,
  };
}

export function createSession(
  overrides: {
    user?: Partial<NonNullable<Session>["user"]>;
    session?: Partial<NonNullable<Session>["session"]>;
  } = {},
): NonNullable<Session> {
  // Resolve the user first so the session's `userId` follows a caller's
  // `user.id` override automatically. Without this, tests that override
  // only one of the two would silently produce inconsistent fixtures.
  const user: NonNullable<Session>["user"] = {
    id: "user-1",
    name: "Test User",
    email: "test@example.com",
    emailVerified: true,
    createdAt: new Date("2025-01-01T00:00:00.000Z"),
    updatedAt: new Date("2025-01-01T00:00:00.000Z"),
    image: null,
    registered: true,
    ...overrides.user,
  };
  return {
    user,
    session: {
      id: "session-1",
      userId: user.id,
      token: "test-token",
      expiresAt: new Date("2099-01-01T00:00:00.000Z"),
      createdAt: new Date("2025-01-01T00:00:00.000Z"),
      updatedAt: new Date("2025-01-01T00:00:00.000Z"),
      ipAddress: null,
      userAgent: null,
      ...overrides.session,
    },
  };
}

// ── Sign-in methods ─────────────────────────────────────────────

type LinkedAccount = NonNullable<ReturnType<typeof useLinkedAccounts>["data"]>[number];
type AccountInfo = NonNullable<ReturnType<typeof useAccountInfo>["data"]>;
type Passkey = NonNullable<ReturnType<typeof usePasskeys>["data"]>[number];

interface OAuthApproval {
  id: string;
  clientId: string;
  userId: string;
  scopes: string[];
  createdAt: Date;
  updatedAt: Date;
}

let oauthApprovalSeq = 0;

export function createOAuthApproval(overrides: Partial<OAuthApproval> = {}): OAuthApproval {
  const sequence = ++oauthApprovalSeq;
  return {
    id: `approval-${sequence}`,
    clientId: `app-${sequence}`,
    userId: "user-1",
    scopes: ["openid", "openjii:read"],
    createdAt: new Date(2026, 6, 1, 12),
    updatedAt: new Date(2026, 6, 2, 12),
    ...overrides,
  };
}

let linkedAccountSeq = 0;

/** An `accounts` row as `listAccounts` answers it: `id` is the row id, `accountId` the provider's. */
export function createLinkedAccount(overrides: Partial<LinkedAccount> = {}): LinkedAccount {
  linkedAccountSeq++;
  return {
    id: `account-row-${linkedAccountSeq}`,
    userId: "user-1",
    providerId: "github",
    accountId: `${100000 + linkedAccountSeq}`,
    scopes: [],
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

/** What `accountInfo` answers for a GitHub row; `data` is the provider's own profile. */
export function createAccountInfo(overrides: Partial<AccountInfo> = {}): AccountInfo {
  const account = overrides.account ?? createLinkedAccount();
  return {
    account: { id: account.id, providerId: account.providerId, accountId: account.accountId },
    user: { name: "Test User", email: null, emailVerified: true },
    data: { login: "test-user" },
    ...overrides,
  };
}

let passkeySeq = 0;

export function createPasskey(overrides: Partial<Passkey> = {}): Passkey {
  passkeySeq++;
  return {
    id: `passkey-${passkeySeq}`,
    name: `Passkey ${passkeySeq}`,
    publicKey: "public-key",
    userId: "user-1",
    credentialID: `credential-${passkeySeq}`,
    counter: 0,
    deviceType: "multiDevice",
    backedUp: true,
    transports: "internal",
    createdAt: new Date("2026-07-01T00:00:00.000Z"),
    aaguid: undefined,
    ...overrides,
  };
}

// ── Macro ───────────────────────────────────────────────────────

let macroSeq = 0;

export function createMacro(overrides: Partial<Macro> = {}): Macro {
  macroSeq++;
  return {
    id: `macro-${macroSeq}-${crypto.randomUUID().slice(0, 8)}`,
    name: `Macro ${macroSeq}`,
    filename: `macro_${macroSeq}.py`,
    description: `Description for macro ${macroSeq}`,
    language: "python",
    code: 'print("hello")',
    sortOrder: null,
    createdBy: "user-1",
    createdByName: "Test User",
    forkedFrom: null,
    organizationId: null,
    visibility: "public",
    createdAt: "2025-01-01T00:00:00.000Z",
    updatedAt: "2025-01-10T00:00:00.000Z",
    ...overrides,
  };
}

// ── Protocol ────────────────────────────────────────────────────

let protocolSeq = 0;

export function createProtocol(overrides: Partial<Protocol> = {}): Protocol {
  protocolSeq++;
  return {
    id: `protocol-${protocolSeq}-${crypto.randomUUID().slice(0, 8)}`,
    name: `Protocol ${protocolSeq}`,
    description: `Description for protocol ${protocolSeq}`,
    code: [{ _protocol_set_: [] }],
    family: "multispeq",
    sortOrder: null,
    createdBy: "user-1",
    createdByName: "Test User",
    forkedFrom: null,
    organizationId: null,
    visibility: "public",
    createdAt: "2025-01-01T00:00:00.000Z",
    updatedAt: "2025-01-10T00:00:00.000Z",
    ...overrides,
  };
}

export function createProtocolMacroEntry(
  overrides: Partial<ProtocolMacroEntry> = {},
): ProtocolMacroEntry {
  return {
    protocolId: "protocol-1",
    macro: createMacro(),
    addedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

export function createMacroProtocolEntry(
  overrides: Partial<MacroProtocolEntry> = {},
): MacroProtocolEntry {
  return {
    macroId: "macro-1",
    protocol: createProtocol(),
    addedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

let workbookSeq = 0;

export function createWorkbook(overrides: Partial<Workbook> = {}): Workbook {
  workbookSeq++;
  return {
    id: crypto.randomUUID(),
    name: `Workbook ${workbookSeq}`,
    description: `Description for workbook ${workbookSeq}`,
    cells: [],
    metadata: {},
    createdBy: "user-1",
    createdByName: "Test User",
    forkedFrom: null,
    organizationId: null,
    visibility: "public",
    createdAt: "2025-01-01T00:00:00.000Z",
    updatedAt: "2025-01-10T00:00:00.000Z",
    ...overrides,
  };
}

// ── User Profile ────────────────────────────────────────────────

export function createUserProfile(overrides: Partial<UserSearchResult> = {}): UserSearchResult {
  return {
    userId: "user-1",
    firstName: "Test",
    lastName: "User",
    bio: null,
    activated: true,
    email: "test@example.com",
    matchedEmail: false,
    ...overrides,
  };
}

/** The profile route's response, which carries the ORCID iD rather than the email. */
export function createUserProfileResponse(
  overrides: Partial<UserProfileResponse> = {},
): UserProfileResponse {
  return {
    firstName: "Test",
    lastName: "User",
    bio: null,
    activated: true,
    avatarUrl: null,
    orcidId: null,
    position: null,
    affiliation: null,
    affiliationRor: null,
    country: null,
    links: [],
    researchInterests: [],
    orcidImportedAt: null,
    ...overrides,
  };
}

/** The profile as the account page edits it: the name always set, every other field empty. */
export function createEditableProfile(overrides: Partial<EditableProfile> = {}): EditableProfile {
  return {
    firstName: "Test",
    lastName: "User",
    bio: "",
    position: null,
    affiliation: null,
    affiliationRor: null,
    country: null,
    links: [],
    researchInterests: [],
    ...overrides,
  };
}

/** What an ORCID record offers a profile; every field is on offer unless overridden. */
export function createOrcidImportRecord(
  overrides: Partial<OrcidImportRecord> = {},
): OrcidImportRecord {
  return {
    name: { firstName: "Josiah", lastName: "Carberry" },
    position: "Professor",
    bio: "Josiah Carberry is a fictitious person.",
    affiliation: "Wageningen University & Research",
    affiliationRor: "04qw24q55",
    country: "NL",
    links: [{ label: "Wikipedia Entry", url: "http://en.wikipedia.org/wiki/Josiah_Carberry" }],
    identifiers: [
      {
        label: "Scopus Author ID",
        url: "http://www.scopus.com/inward/authorDetails.url?authorID=7007156898",
      },
    ],
    researchInterests: ["psychoceramics", "ionian philology"],
    ...overrides,
  };
}

/** The import preview for ORCID's own fictional example record. */
export function createOrcidImportPreview(
  overrides: Partial<OrcidImportPreview> = {},
): OrcidImportPreview {
  return {
    record: createOrcidImportRecord(),
    notes: [],
    ...overrides,
  };
}

/** A grantee-picker candidate: outside the owning org and ungranted unless overridden. */
export function createGranteeUser(overrides: Partial<GranteeUserDto> = {}): GranteeUserDto {
  return {
    userId: "user-1",
    firstName: "Test",
    lastName: "User",
    email: "test@example.com",
    matchedEmail: false,
    avatarUrl: null,
    organizationRole: null,
    existingGrantRole: null,
    ...overrides,
  };
}

// ── Capability signal (detail responses) ────────────────────────

/**
 * A fully enabled capability fixture. Override individual flags or use
 * `readOnlyCapabilities` for a viewer.
 */
export function createCapabilities(
  overrides: Partial<ResourceCapabilities> = {},
): ResourceCapabilities {
  return {
    canContribute: true,
    canUpdate: true,
    canManage: true,
    canShare: true,
    canLeave: true,
    canTransfer: true,
    ...overrides,
  };
}

/** A grantee with read access only — nothing contributable, editable or shareable. */
export const readOnlyCapabilities: ResourceCapabilities = {
  canContribute: false,
  canUpdate: false,
  canManage: false,
  canShare: false,
  canLeave: false,
  canTransfer: false,
};

export function createMacroDetail(overrides: Partial<MacroDetail> = {}): MacroDetail {
  return { ...createMacro(overrides), capabilities: createCapabilities(), ...overrides };
}

export function createProtocolDetail(overrides: Partial<ProtocolDetail> = {}): ProtocolDetail {
  return { ...createProtocol(overrides), capabilities: createCapabilities(), ...overrides };
}

export function createWorkbookDetail(overrides: Partial<WorkbookDetail> = {}): WorkbookDetail {
  return { ...createWorkbook(overrides), capabilities: createCapabilities(), ...overrides };
}

// ── Resource grant (sharing) ────────────────────────────────────

let grantSeq = 0;

/**
 * A direct grant as `GET /{resourceType}/{id}/collaborators` returns it. Defaults
 * to a user grantee who *is* an org member (so `isOutsideCollaborator` is false)
 * with the read-only `viewer` role.
 */
export function createResourceGrant(overrides: Partial<ResourceGrantDto> = {}): ResourceGrantDto {
  grantSeq++;
  return {
    kind: "grant",
    id: `grant-${grantSeq}`,
    resourceType: "experiment",
    resourceId: "resource-1",
    granteeType: "user",
    granteeId: `user-${grantSeq}`,
    role: "viewer",
    createdAt: "2026-01-01T00:00:00.000Z",
    createdBy: "owner-1",
    isOutsideCollaborator: false,
    owningOrganization: null,
    grantee: {
      type: "user",
      displayName: "Grace Hopper",
      email: "grace@example.com",
      avatarUrl: null,
      memberCount: null,
    },
    ...overrides,
  };
}

/**
 * An org-derived row as the collaborators endpoint synthesizes it from the resource's
 * owning organization. Carries no grant id and no role — there is nothing to
 * change or revoke on it, beyond an `inertGrant` when one is left over.
 */
export function createResourceOwner(overrides: Partial<ResourceOwnerDto> = {}): ResourceOwnerDto {
  grantSeq++;
  return {
    kind: "owner",
    granteeType: "user",
    organizationName: "Greenhouse Lab",
    granteeId: `owner-${grantSeq}`,
    inertGrant: null,
    grantee: {
      type: "user",
      displayName: "Ada Lovelace",
      email: "ada@example.com",
      avatarUrl: null,
      memberCount: null,
    },
    ...overrides,
  };
}

// ── Organizations ───────────────────────────────────────────────

let organizationSeq = 0;

/** An organization profile as `GET /organizations/{id}` returns it. */
export function createOrganizationProfile(
  overrides: Partial<OrganizationProfile> = {},
): OrganizationProfile {
  organizationSeq++;
  return {
    id: `org-${organizationSeq}`,
    name: "Greenhouse Lab",
    slug: "greenhouse-lab",
    logo: null,
    type: "research_institute",
    description: null,
    website: null,
    location: null,
    rorId: null,
    visibility: "private",
    memberCount: 3,
    resourceCount: 7,
    createdAt: "2024-03-04T09:00:00.000Z",
    role: "owner",
    membershipStatus: "member",
    ...overrides,
  };
}

/** A ROR record as the ROR routes return it; defaults to a university that fills all three fields. */
export function createRorOrganization(overrides: Partial<RorOrganization> = {}): RorOrganization {
  return {
    rorId: "04qw24q55",
    name: "Wageningen University & Research",
    location: "Wageningen, The Netherlands",
    fill: {
      type: "university",
      location: "Wageningen, The Netherlands",
      website: "https://www.wur.nl/",
    },
    ...overrides,
  };
}

/** A directory row. Defaults to an organization the caller does not belong to. */
export function createOrganizationDirectoryEntry(
  overrides: Partial<OrganizationDirectoryEntry> = {},
): OrganizationDirectoryEntry {
  organizationSeq++;
  return {
    id: `org-${organizationSeq}`,
    name: "Greenhouse Lab",
    slug: "greenhouse-lab",
    logo: null,
    type: "university",
    description: null,
    location: null,
    rorId: null,
    memberCount: 4,
    resourceCount: 0,
    visibility: "public",
    membershipStatus: "none",
    ...overrides,
  };
}

/** A my-organizations row. Personal workspaces are flagged, not excluded. */
export function createMyOrganization(overrides: Partial<MyOrganization> = {}): MyOrganization {
  organizationSeq++;
  return {
    id: `org-${organizationSeq}`,
    name: "Greenhouse Lab",
    slug: "greenhouse-lab",
    description: null,
    visibility: "private",
    role: "member",
    isPersonal: false,
    memberCount: 4,
    resourceCount: 0,
    showOnProfile: false,
    ...overrides,
  };
}

/** A roster row that can carry a legacy role value. */
export function createOrganizationMember(
  overrides: Partial<OrganizationMember> = {},
): OrganizationMember {
  organizationSeq++;
  return {
    userId: `user-${organizationSeq}`,
    firstName: "Grace",
    lastName: "Hopper",
    email: `grace-${organizationSeq}@example.com`,
    avatarUrl: null,
    role: "member",
    joinedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

export function createOrganizationTeam(
  overrides: Partial<OrganizationTeam> = {},
): OrganizationTeam {
  organizationSeq++;
  return {
    id: `team-${organizationSeq}`,
    name: "Imaging",
    organizationId: "org-1",
    createdAt: "2026-01-01T00:00:00.000Z",
    members: [],
    ...overrides,
  };
}

/**
 * A showcase row. Defaults to an experiment, since that is the only type carrying
 * meta a caller is likely to want to override; pass `type` for the others.
 *
 * Per-type meta is picked by type, not merged: a `device` with no `deviceType` reaches
 * `getSensorFamilyLabel(undefined)`, which throws rather than degrading.
 */
export function createOrganizationResource(
  overrides: Partial<OrganizationResource> = {},
): OrganizationResource {
  organizationSeq++;
  const type = overrides.type ?? "experiment";
  const meta =
    type === "experiment"
      ? { status: "active" }
      : type === "protocol"
        ? { family: "multispeq" }
        : type === "macro"
          ? { language: "python" }
          : type === "device"
            ? { deviceType: "multispeq" }
            : type === "device_group"
              ? { memberCount: 3 }
              : {};

  return {
    type,
    id: `resource-${organizationSeq}`,
    name: `Canopy series ${organizationSeq}`,
    description: null,
    visibility: "public",
    updatedAt: "2026-01-01T00:00:00.000Z",
    collaboratorCount: 1,
    ...meta,
    ...overrides,
  } as OrganizationResource;
}

/** A grant naming one of the organization's teams. */
export function createOrganizationTeamGrant(
  overrides: Partial<OrganizationTeamGrant> = {},
): OrganizationTeamGrant {
  organizationSeq++;
  return {
    id: `grant-${organizationSeq}`,
    teamId: "team-1",
    resourceType: "experiment",
    resourceId: `resource-${organizationSeq}`,
    resourceName: `Canopy series ${organizationSeq}`,
    role: "viewer",
    ...overrides,
  };
}

export function createOrganizationJoinRequest(
  overrides: Partial<OrganizationJoinRequest> = {},
): OrganizationJoinRequest {
  organizationSeq++;
  return {
    id: `request-${organizationSeq}`,
    organizationId: "org-1",
    user: {
      id: `user-${organizationSeq}`,
      firstName: "Alan",
      lastName: "Turing",
      email: `alan-${organizationSeq}@example.com`,
      avatarUrl: null,
    },
    message: null,
    status: "pending",
    decidedBy: null,
    decidedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

// ── Experiment Visualization ────────────────────────────────────

let vizSeq = 0;

// Accept any object in `config` so tests can pass typed `defaultConfig()`
// results into the schema's opaque `Record<string, unknown>` slot.
type VisualizationOverrides = Omit<Partial<ExperimentVisualization>, "config"> & {
  config?: object;
};

export function createVisualization(
  overrides: VisualizationOverrides = {},
): ExperimentVisualization {
  vizSeq++;
  const { config: configOverride, ...rest } = overrides;
  return {
    id: `viz-${vizSeq}-${crypto.randomUUID().slice(0, 8)}`,
    name: `Visualization ${vizSeq}`,
    description: `Description for visualization ${vizSeq}`,
    experimentId: "exp-1",
    chartFamily: "basic",
    chartType: "line",
    config: (configOverride as Record<string, unknown> | undefined) ?? {},
    dataConfig: {
      tableName: "test_table",
      dataSources: [
        { tableName: "test_table", columnName: "time", role: "x" },
        { tableName: "test_table", columnName: "value", role: "y" },
      ],
    },
    createdBy: "user-1",
    createdByName: "Test User",
    createdAt: "2024-01-01T00:00:00.000Z",
    updatedAt: "2024-01-15T00:00:00.000Z",
    ...rest,
  };
}

// ── Experiment Table Metadata ───────────────────────────────────

let tableSeq = 0;

export function createExperimentTable(
  overrides: Partial<ExperimentTableMetadata> = {},
): ExperimentTableMetadata {
  tableSeq++;
  return {
    identifier: `table_${tableSeq}`,
    tableType: "static",
    displayName: `Table ${tableSeq}`,
    totalRows: 100,
    latestRowAt: null,
    schemaRevision: null,
    defaultSortColumn: undefined,
    errorColumn: undefined,
    ...overrides,
  };
}

// ── Place Search Result ─────────────────────────────────────────

let placeSeq = 0;

export function createPlace(
  overrides: Partial<ExperimentPlaceSearchResult> = {},
): ExperimentPlaceSearchResult {
  placeSeq++;
  return {
    label: `Place ${placeSeq}`,
    latitude: 52.52,
    longitude: 13.405,
    country: undefined,
    region: undefined,
    municipality: undefined,
    postalCode: undefined,
    ...overrides,
  };
}

// ── ExperimentLocation ────────────────────────────────────────────────────

let locationSeq = 0;

export function createLocation(overrides: Partial<ExperimentLocation> = {}): ExperimentLocation {
  locationSeq++;
  return {
    id: `loc-${locationSeq}-${crypto.randomUUID().slice(0, 8)}`,
    name: `ExperimentLocation ${locationSeq}`,
    latitude: 42.36 + locationSeq * 0.01,
    longitude: -71.06 + locationSeq * 0.01,
    country: "US",
    region: "Massachusetts",
    municipality: "Boston",
    postalCode: undefined,
    addressLabel: undefined,
    createdAt: "2024-01-01T00:00:00.000Z",
    updatedAt: "2024-01-01T00:00:00.000Z",
    ...overrides,
  };
}

// ── Experiment Data Table (with data) ───────────────────────────

type ExperimentDataTable = ExperimentDataResponse[number];

let dataTableSeq = 0;

export function createExperimentDataTable(
  overrides: Partial<ExperimentDataTable> = {},
): ExperimentDataTable {
  dataTableSeq++;
  return {
    name: `table_${dataTableSeq}`,
    catalog_name: "catalog",
    schema_name: "schema",
    totalRows: 2,
    page: 1,
    pageSize: 100,
    totalPages: 1,
    data: {
      columns: [
        { name: "time", type_name: "DOUBLE", type_text: "DOUBLE" },
        { name: "value", type_name: "DOUBLE", type_text: "DOUBLE" },
      ],
      rows: [
        { time: 1, value: 10 },
        { time: 2, value: 20 },
      ],
      totalRows: 2,
      truncated: false,
    },
    ...overrides,
  };
}

// ── ExperimentFlow ────────────────────────────────────────────────────────

type FlowNode = ExperimentFlowGraph["nodes"][number];

let flowSeq = 0;

export function createFlowNode(
  overrides: Partial<FlowNode> & { type?: FlowNode["type"]; content?: FlowNode["content"] } = {},
): FlowNode {
  flowSeq++;
  const type = overrides.type ?? "instruction";
  const content =
    overrides.content ??
    (type === "measurement"
      ? { protocolId: crypto.randomUUID() }
      : type === "analysis"
        ? { macroId: crypto.randomUUID() }
        : { text: `Step ${flowSeq}` });

  return {
    id: `node-${flowSeq}`,
    type,
    name: `Node ${flowSeq}`,
    content,
    isStart: false,
    ...overrides,
  };
}

export function createFlow(
  overrides: Partial<Omit<ExperimentFlow, "graph">> & { graph?: Partial<ExperimentFlowGraph> } = {},
): ExperimentFlow {
  const { graph: graphOverrides, ...rest } = overrides;
  const defaultNode = createFlowNode({ isStart: true });
  return {
    id: crypto.randomUUID(),
    experimentId: "exp-1",
    graph: {
      nodes: [defaultNode],
      edges: [],
      ...graphOverrides,
    },
    createdAt: "2024-01-01T00:00:00.000Z",
    updatedAt: "2024-01-01T00:00:00.000Z",
    ...rest,
  };
}

// ── ExperimentExportRecord ────────────────────────────────────────────────

let exportSeq = 0;

export function createExportRecord(
  overrides: Partial<ExperimentExportRecord> = {},
): ExperimentExportRecord {
  exportSeq++;
  return {
    exportId: `export-${exportSeq}-${crypto.randomUUID().slice(0, 8)}`,
    experimentId: "exp-1",
    tableName: "raw_data",
    format: "csv",
    status: "completed",
    rowCount: 100,
    totalBytes: 1024,
    partCount: 1,
    errorCode: null,
    createdBy: "user-1",
    createdAt: "2024-01-01T00:00:00Z",
    completedAt: "2024-01-01T00:05:00Z",
    expiresAt: "2024-01-31T00:05:00Z",
    ...overrides,
  };
}

// ── Invitation ──────────────────────────────────────────────────

let invitationSeq = 0;

export function createInvitation(overrides: Partial<Invitation> = {}): Invitation {
  invitationSeq++;
  return {
    id: `inv-${invitationSeq}-${crypto.randomUUID().slice(0, 8)}`,
    resourceType: "experiment",
    resourceId: crypto.randomUUID(),
    email: `user${invitationSeq}@example.com`,
    // Least privilege by default; "viewer" is the contributing tier.
    tier: "viewer",
    status: "pending",
    invitedBy: "user-1",
    invitedByName: "Test User",
    resourceName: `Experiment ${invitationSeq}`,
    createdAt: "2025-01-01T00:00:00.000Z",
    updatedAt: "2025-01-01T00:00:00.000Z",
    ...overrides,
  };
}

let cellSeq = 0;

export function createMarkdownCell(overrides: Partial<MarkdownCell> = {}): MarkdownCell {
  cellSeq++;
  return {
    id: `cell-md-${cellSeq}`,
    type: "markdown",
    content: "",
    isCollapsed: false,
    ...overrides,
  };
}

export function createProtocolCell(overrides: Partial<ProtocolCell> = {}): ProtocolCell {
  cellSeq++;
  return {
    id: `cell-proto-${cellSeq}`,
    type: "protocol",
    payload: { protocolId: crypto.randomUUID(), version: 1 },
    isCollapsed: false,
    ...overrides,
  };
}

export function createCommandCell(
  overrides: Partial<Omit<CommandCell, "payload">> & {
    payload?: Partial<{ format: "string" | "json" | "yaml"; content: string; name: string }>;
  } = {},
): CommandCell {
  cellSeq++;
  const { payload, ...rest } = overrides;
  return {
    id: `cell-cmd-${cellSeq}`,
    type: "command",
    isCollapsed: false,
    ...rest,
    payload: {
      format: payload?.format ?? "string",
      content: payload?.content ?? "battery",
      ...(payload?.name !== undefined ? { name: payload.name } : {}),
    },
  };
}

export function createMacroCell(overrides: Partial<MacroCell> = {}): MacroCell {
  cellSeq++;
  return {
    id: `cell-macro-${cellSeq}`,
    type: "macro",
    payload: { macroId: crypto.randomUUID(), language: "python" },
    isCollapsed: false,
    ...overrides,
  };
}

export function createQuestionCell(overrides: Partial<QuestionCell> = {}): QuestionCell {
  cellSeq++;
  return {
    id: `cell-q-${cellSeq}`,
    type: "question",
    name: `question_${cellSeq}`,
    question: { kind: "open_ended", text: "Enter a value", required: false },
    isCollapsed: false,
    isAnswered: false,
    ...overrides,
  };
}

export function createOutputCell(overrides: Partial<OutputCell> = {}): OutputCell {
  cellSeq++;
  return {
    id: `cell-out-${cellSeq}`,
    type: "output",
    producedBy: `cell-proto-${cellSeq}`,
    isCollapsed: false,
    ...overrides,
  };
}

/** Schedule saved with a MultispeQ run: one three-pulse block on LED 3, detector 1. */
export function createRunTiming(overrides: Partial<RunTiming> = {}): RunTiming {
  return {
    model: MODEL,
    profile: PROFILE,
    revision: "1",
    code: [
      {
        pulses: [3],
        pulse_distance: [1000],
        pulsed_lights: [[3]],
        detectors: [[1]],
        pulse_length: [[30]],
        pulsed_lights_brightness: [[80]],
        nonpulsed_lights: [[2]],
        nonpulsed_lights_brightness: [[120]],
      },
    ],
    ...overrides,
  };
}

export function createBranchCell(overrides: Partial<BranchCell> = {}): BranchCell {
  cellSeq++;
  return {
    id: `cell-branch-${cellSeq}`,
    type: "branch",
    paths: [
      {
        id: `path-${cellSeq}-1`,
        label: "Yes",
        color: "#22c55e",
        conditions: [
          {
            id: `cond-${cellSeq}-1`,
            sourceCellId: `cell-q-${cellSeq}`,
            field: "answer",
            operator: "eq",
            value: "yes",
          },
        ],
      },
    ],
    isCollapsed: false,
    ...overrides,
  };
}

// ── Experiment Dashboard ────────────────────────────────────────

let dashboardSeq = 0;
let dashboardWidgetSeq = 0;

function uuid(): string {
  return crypto.randomUUID();
}

export function createRichTextWidget(
  overrides: Partial<ExperimentRichTextWidget> = {},
): ExperimentRichTextWidget {
  dashboardWidgetSeq++;
  return {
    id: uuid(),
    type: "richText",
    layout: { col: 0, row: 0, colSpan: 6, rowSpan: 2 },
    config: { html: `<p>Widget ${dashboardWidgetSeq}</p>` },
    ...overrides,
  };
}

export function createVisualizationWidget(
  overrides: Partial<ExperimentVisualizationWidget> = {},
): ExperimentVisualizationWidget {
  dashboardWidgetSeq++;
  const { config: configOverride, ...rest } = overrides;
  return {
    id: uuid(),
    type: "visualization",
    layout: { col: 0, row: 0, colSpan: 6, rowSpan: 4 },
    config: {
      showTitle: true,
      showDescription: false,
      ...configOverride,
    },
    ...rest,
  };
}

export function createTableWidget(
  overrides: Partial<ExperimentTableWidget> = {},
): ExperimentTableWidget {
  dashboardWidgetSeq++;
  const { config: configOverride, ...rest } = overrides;
  return {
    id: uuid(),
    type: "table",
    layout: { col: 0, row: 0, colSpan: 6, rowSpan: 4 },
    config: {
      pageSize: 25,
      showTitle: true,
      showDescription: true,
      ...configOverride,
    },
    ...rest,
  };
}

// Accept Partial<config> so tests don't have to repeat showTitle/showDescription
// when they only care about column/operator/value/tableName.
type FilterWidgetOverrides = Omit<Partial<ExperimentFilterWidget>, "config"> & {
  config?: Partial<ExperimentFilterWidget["config"]>;
};

export function createFilterWidget(overrides: FilterWidgetOverrides = {}): ExperimentFilterWidget {
  dashboardWidgetSeq++;
  const { config: configOverride, ...rest } = overrides;
  return {
    id: uuid(),
    type: "filter",
    layout: { col: 0, row: 0, colSpan: 3, rowSpan: 1 },
    config: {
      showTitle: true,
      showDescription: true,
      ...configOverride,
    },
    ...rest,
  };
}

export function createDashboardLayout(
  overrides: Partial<ExperimentDashboardLayout> = {},
): ExperimentDashboardLayout {
  return {
    columns: 12,
    rowHeight: 80,
    gap: 16,
    ...overrides,
  };
}

export function createExperimentDashboard(
  overrides: Partial<Omit<ExperimentDashboard, "layout" | "widgets">> & {
    layout?: Partial<ExperimentDashboardLayout>;
    widgets?: ExperimentDashboardWidget[];
  } = {},
): ExperimentDashboard {
  dashboardSeq++;
  const { layout: layoutOverrides, widgets, ...rest } = overrides;
  return {
    id: uuid(),
    experimentId: uuid(),
    name: `Dashboard ${dashboardSeq}`,
    description: `Description for dashboard ${dashboardSeq}`,
    layout: createDashboardLayout(layoutOverrides),
    widgets: widgets ?? [],
    createdBy: uuid(),
    createdByName: "Test User",
    createdAt: "2025-01-01T00:00:00.000Z",
    updatedAt: "2025-01-15T00:00:00.000Z",
    ...rest,
  };
}

let versionSeq = 0;

export function createWorkbookVersionSummary(
  overrides: Partial<WorkbookVersionSummary> = {},
): WorkbookVersionSummary {
  versionSeq++;
  return {
    id: crypto.randomUUID(),
    workbookId: crypto.randomUUID(),
    version: versionSeq,
    createdAt: "2025-01-01T00:00:00.000Z",
    createdBy: "user-1",
    ...overrides,
  };
}

// ── Upload Record ──────────────────────────────────────────────

let uploadSeq = 0;

export function createUpload(
  overrides: Partial<ExperimentUploadRecord> = {},
): ExperimentUploadRecord {
  uploadSeq++;
  return {
    uploadId: uuid(),
    experimentId: uuid(),
    uploadTableId: uuid(),
    uploadTableName: `upload_table_${uploadSeq}`,
    sourceKind: "csv",
    status: "completed",
    fileCount: 1,
    rowCount: 100,
    rejectedFiles: [],
    errorCode: null,
    createdBy: uuid(),
    createdAt: "2026-01-01T00:00:00.000Z",
    completedAt: "2026-01-01T00:05:00.000Z",
    ...overrides,
  };
}

// ── IoT Device ──────────────────────────────────────────────────

let iotDeviceSeq = 0;

export function createIotDevice(
  overrides: Partial<IotDeviceWithConnectivity> = {},
): IotDeviceWithConnectivity {
  iotDeviceSeq++;
  const thingName = `ambyte_${iotDeviceSeq}`;
  return {
    id: crypto.randomUUID(),
    thingName,
    thingArn: `arn:aws:iot:eu-central-1:000000000000:thing/${thingName}`,
    serialNumber: `SN-${iotDeviceSeq}`,
    name: `Device ${iotDeviceSeq}`,
    deviceType: "ambyte",
    status: "registered",
    certificateId: null,
    certificateArn: null,
    createdBy: crypto.randomUUID(),
    organizationId: null,
    visibility: "private",
    benchReferenceAt: null,
    benchReferenceBy: null,
    createdAt: "2025-01-01T00:00:00.000Z",
    updatedAt: "2025-01-10T00:00:00.000Z",
    // Unknown by default: the fleet index is an enrichment, not a given.
    connectivity: null,
    boundExperimentCount: 0,
    ...overrides,
  };
}

let experimentDeviceEntrySeq = 0;

export function createExperimentDeviceEntry(
  overrides: Partial<ExperimentDeviceEntry> = {},
): ExperimentDeviceEntry {
  experimentDeviceEntrySeq++;
  return {
    device: createIotDevice(),
    clientId: `publisher-${experimentDeviceEntrySeq}`,
    binding: null,
    connectivity: null,
    lastDataAt: null,
    recentData: null,
    reported: null,
    canView: true,
    ...overrides,
  };
}

/**
 * A device as its detail route returns it: the registry row plus the caller's
 * capabilities. Defaults to the owner's view — full control, and no grant of their
 * own to leave, because owning is not a grant.
 */
export function createIotDeviceDetail(overrides: Partial<IotDeviceDetail> = {}): IotDeviceDetail {
  return {
    ...createIotDevice(overrides),
    capabilities: createCapabilities({ canContribute: false, canLeave: false }),
    credentialsNotOnUnit: false,
    ...overrides,
  };
}

// ── Calibration ─────────────────────────────────────────────────

let calibrationSeq = 0;

/** The simplest procedure: read the device raw, type in a handheld reference, three times. */
export function createCalibrationDefinition(
  overrides: Partial<CalibrationDefinition> = {},
): CalibrationDefinition {
  calibrationSeq++;
  return {
    id: crypto.randomUUID(),
    family: "minipar",
    name: `PAR calibration ${calibrationSeq}`,
    description: "Three light levels against a handheld reference meter.",
    version: 1,
    captureProcedure: {
      instruments: [{ role: "dut" }],
      steps: [
        {
          kind: "sweep",
          series: "par_sweep",
          stimulus: {
            operator: "Expose the sensor to {value} light and wait for it to settle",
            values: ["bright", "medium", "dim"],
          },
          read: [
            { instrument: "dut", command: "par_raw", as: "par_raw" },
            { operator: "Enter the reference meter reading", as: "par_ref", type: "number" },
          ],
        },
      ],
    },
    script: "submit({})",
    outputSchema: {
      blocks: {
        par: {
          slope: { type: "number", min: 0.1, max: 10 },
          intercept: { type: "number", min: -100, max: 100 },
        },
      },
    },
    minFirmwareVersion: null,
    maxFirmwareVersion: null,
    organizationId: null,
    visibility: "public",
    createdBy: crypto.randomUUID(),
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
    ...overrides,
  };
}

export function createCalibrationDefinitionDetail(
  overrides: Partial<CalibrationDefinitionDetail> = {},
): CalibrationDefinitionDetail {
  return {
    ...createCalibrationDefinition(overrides),
    isDraft: true,
    releasedAt: null,
    releasedBy: null,
    latestReleasedVersion: null,
    capabilities: createCapabilities(),
    runCount: 0,
    testRunCount: 0,
    hasTestRuns: false,
    ...overrides,
  };
}

export function createCalibrationDefinitionSummary(
  overrides: Partial<CalibrationDefinitionSummary> = {},
): CalibrationDefinitionSummary {
  const {
    captureProcedure: _procedure,
    script: _script,
    outputSchema: _schema,
    minFirmwareVersion: _minimum,
    maxFirmwareVersion: _maximum,
    ...summary
  } = createCalibrationDefinition();
  return {
    ...summary,
    isDraft: false,
    releasedAt: "2026-09-02T00:00:00.000Z",
    releasedBy: summary.createdBy,
    latestReleasedVersion: summary.version,
    ...overrides,
  };
}

export function createCalibrationDefinitionVersion(
  overrides: Partial<CalibrationDefinitionVersion> = {},
): CalibrationDefinitionVersion {
  const { id, captureProcedure, script, outputSchema, createdBy } = createCalibrationDefinition();
  return {
    id: crypto.randomUUID(),
    definitionId: id,
    version: 1,
    captureProcedure,
    script,
    outputSchema,
    minFirmwareVersion: null,
    maxFirmwareVersion: null,
    createdBy,
    createdAt: "2026-09-02T00:00:00.000Z",
    ...overrides,
  };
}

export function createCalibrationDefinitionVersionSummary(
  overrides: Partial<CalibrationDefinitionVersionSummary> = {},
): CalibrationDefinitionVersionSummary {
  const {
    captureProcedure: _procedure,
    script: _script,
    outputSchema: _schema,
    ...summary
  } = createCalibrationDefinitionVersion();
  return { ...summary, releasedByName: "Bench Lead", ...overrides };
}

/** A lamp supply answering `*IDN?` at 9600 baud, one setpoint and one reading. */
export function createBenchInstrumentDeclaration(
  overrides: Partial<BenchInstrumentDeclaration> = {},
): BenchInstrumentDeclaration {
  const id = overrides.id ?? crypto.randomUUID();
  const createdBy = crypto.randomUUID();
  return {
    id,
    organizationId: crypto.randomUUID(),
    createdBy,
    createdAt: "2026-12-01T09:00:00.000Z",
    updatedAt: "2026-12-01T09:00:00.000Z",
    latestRevision: {
      declarationId: id,
      revision: 1,
      createdBy,
      createdAt: "2026-12-01T09:00:00.000Z",
      name: "Rigol lamp supply",
      identityCommand: "*IDN?",
      identityText: "RIGOL TECHNOLOGIES,DP832",
      baudRate: 9600,
      lineEnding: "crlf",
      setpoints: [
        { name: "current_a", unit: "A", command: "CURR {value}", min: 0, max: 3, decimals: 3 },
      ],
      readings: [
        { name: "current_out", unit: "A", command: "MEAS:CURR?", pattern: "^([-+0-9.]+)$" },
      ],
      isReference: false,
      safeCommand: "OUTP OFF",
    },
    ...overrides,
  };
}

export function createCalibrationRun(overrides: Partial<CalibrationRun> = {}): CalibrationRun {
  return {
    id: crypto.randomUUID(),
    definitionId: crypto.randomUUID(),
    definitionVersion: 1,
    definitionVersionId: crypto.randomUUID(),
    deviceId: crypto.randomUUID(),
    requestedBy: crypto.randomUUID(),
    inputSource: "bench_wizard",
    status: "computed",
    blocks: {
      par: {
        status: "computed",
        coefficients: { slope: 0.96, intercept: -1.08 },
        quality: { passed: true, r2: 0.9998, nrmse: 0.004 },
      },
    },
    skippedSeries: null,
    instruments: null,
    unitName: null,
    preInfo: null,
    postInfo: null,
    firmwareVersion: "1.03",
    errorMessage: null,
    reviewedBy: null,
    reviewedAt: null,
    finishedAt: "2026-09-01T10:00:05.000Z",
    sittingId: null,
    createdAt: "2026-09-01T10:00:00.000Z",
    updatedAt: "2026-09-01T10:00:05.000Z",
    ...overrides,
  };
}

export function createFlashAction(overrides: Partial<FlashAction> = {}): FlashAction {
  return {
    id: crypto.randomUUID(),
    deviceId: crypto.randomUUID(),
    kind: "flash",
    channel: "bench",
    performedBy: { id: crypto.randomUUID(), name: "Bea Bench" },
    written: { tag: "v1.4.0", version: "1.4.0" },
    outcome: "succeeded",
    failure: null,
    startedAt: "2026-12-01T10:00:00.000Z",
    finishedAt: "2026-12-01T10:02:30.000Z",
    ...overrides,
  };
}

export function createCredentialsAction(
  overrides: Partial<CredentialsAction> = {},
): CredentialsAction {
  return {
    id: crypto.randomUUID(),
    deviceId: crypto.randomUUID(),
    kind: "credentials",
    channel: "bench",
    performedBy: { id: crypto.randomUUID(), name: "Bea Bench" },
    written: {
      thingName: "ambyte_bench_1",
      experimentId: crypto.randomUUID(),
      certificateId: null,
    },
    outcome: "succeeded",
    failure: null,
    startedAt: "2026-12-01T10:00:00.000Z",
    finishedAt: "2026-12-01T10:02:30.000Z",
    ...overrides,
  };
}

export function createFirmwareRelease(overrides: Partial<FirmwareRelease> = {}): FirmwareRelease {
  const version = overrides.version ?? "v1.4.0";
  const asset = (name: string) => ({
    name,
    sizeBytes: 1024,
    downloadUrl: `https://github.com/Jan-IngenHousz-Institute/ambit/releases/download/${version}/${name}`,
  });

  return {
    version,
    name: null,
    publishedAt: "2026-10-06T12:00:00.000Z",
    prerelease: false,
    latest: false,
    notesHtml: null,
    releaseUrl: `https://github.com/Jan-IngenHousz-Institute/ambit/releases/tag/${version}`,
    assets: [
      asset("manifest.json"),
      asset("bootloader.bin"),
      asset("partitions.bin"),
      asset("boot_app0.bin"),
      asset(`ambit-fw-${version}.bin`),
    ],
    ...overrides,
  };
}

export function createCalibrationDefinitionRun(
  overrides: Partial<CalibrationDefinitionRun> = {},
): CalibrationDefinitionRun {
  return {
    id: crypto.randomUUID(),
    definitionId: crypto.randomUUID(),
    definitionVersion: 1,
    definitionVersionId: crypto.randomUUID(),
    deviceId: crypto.randomUUID(),
    deviceName: "MiniPAR 01",
    status: "approved",
    requestedBy: crypto.randomUUID(),
    requestedByName: "Ada Bench",
    reviewedBy: crypto.randomUUID(),
    reviewedByName: "Lin Reviewer",
    reviewedAt: "2026-09-01T10:05:00.000Z",
    finishedAt: "2026-09-01T10:00:05.000Z",
    createdAt: "2026-09-01T10:00:00.000Z",
    blocks: {
      par: { status: "computed", coefficients: { slope: 0.96, intercept: -1.08 }, r2: 0.9998 },
    },
    instruments: null,
    writtenToDeviceAt: "2026-09-01T10:06:00.000Z",
    ...overrides,
  };
}

/** One page of a calibration's runs, holding all of them unless told otherwise. */
export function createCalibrationDefinitionRunPage(
  items: CalibrationDefinitionRun[] = [createCalibrationDefinitionRun()],
  overrides: Partial<CalibrationDefinitionRunPage> = {},
): CalibrationDefinitionRunPage {
  return {
    items,
    page: 1,
    pageSize: 20,
    totalPages: 1,
    totalCount: items.length,
    testRunCount: 0,
    ...overrides,
  };
}

/** A run as the chart's read gives it: each block's single numbers, without its arrays. */
export function createCalibrationDefinitionRunPoint(
  run: CalibrationDefinitionRun = createCalibrationDefinitionRun(),
): CalibrationDefinitionRunPoint {
  const blocks: CalibrationDefinitionRunPoint["blocks"] = {};
  for (const [name, block] of Object.entries(run.blocks ?? {})) {
    blocks[name] = {};
    for (const [coefficient, value] of Object.entries(block.coefficients ?? {})) {
      if (typeof value === "number") {
        blocks[name][coefficient] = value;
      }
    }
  }

  return {
    id: run.id,
    deviceId: run.deviceId,
    deviceName: run.deviceName,
    createdAt: run.createdAt,
    blocks,
  };
}

/** A calibration's runs as its chart plots them, all of them unless told otherwise. */
export function createCalibrationDefinitionRunChart(
  runs: CalibrationDefinitionRunPoint[] = [createCalibrationDefinitionRunPoint()],
  overrides: Partial<CalibrationDefinitionRunChart> = {},
): CalibrationDefinitionRunChart {
  return { runs, totalCount: runs.length, ...overrides };
}

export function createCalibrationRunDetail(
  overrides: Partial<CalibrationRunDetail> = {},
): CalibrationRunDetail {
  return {
    ...createCalibrationRun(),
    payload: {
      par_sweep: [
        { stimulus: 0.8, par_raw: 209.5, par_ref: 200 },
        { stimulus: 2.4, par_raw: 626.2, par_ref: 600 },
      ],
    },
    params: null,
    instruments: null,
    requestedByName: "Bench Operator",
    reviewedByName: null,
    ...overrides,
  };
}

/** A version's range as a run on firmware inside it proved it, on the day the block was approved. */
export function createProvenFirmwareRange(
  overrides: Partial<ProvenFirmwareRange> = {},
): ProvenFirmwareRange {
  return {
    minFirmwareVersion: null,
    maxFirmwareVersion: null,
    provenAt: "2026-09-01T10:00:00.000Z",
    ...overrides,
  };
}

export function createActiveCalibrationBlock(
  overrides: Partial<ActiveCalibrationBlock> = {},
): ActiveCalibrationBlock {
  return {
    coefficients: { slope: 0.96, intercept: -1.08 },
    calibrationId: crypto.randomUUID(),
    runId: crypto.randomUUID(),
    validFrom: "2026-09-01T10:05:00.000Z",
    writtenToDeviceAt: null,
    writeResult: null,
    firmwareRange: null,
    onDevice: null,
    ...overrides,
  };
}

export function createActiveDeviceCalibration(
  overrides: Partial<ActiveDeviceCalibration> = {},
): ActiveDeviceCalibration {
  return {
    deviceId: crypto.randomUUID(),
    blocks: { par: createActiveCalibrationBlock() },
    benchFirmware: null,
    ...overrides,
  };
}

export function createDeviceCalibration(
  overrides: Partial<DeviceCalibration> = {},
): DeviceCalibration {
  return {
    id: crypto.randomUUID(),
    deviceId: crypto.randomUUID(),
    runId: crypto.randomUUID(),
    blocks: { par: { coefficients: { slope: 0.96, intercept: -1.08 } } },
    approvedBy: crypto.randomUUID(),
    validFrom: "2026-09-01T10:05:00.000Z",
    supersededAt: null,
    blockSupersededAt: Object.fromEntries(
      Object.keys(overrides.blocks ?? { par: null }).map((name) => [name, null]),
    ),
    writtenToDeviceAt: null,
    writtenSerial: null,
    writeResults: null,
    writes: [],
    blockWrittenAt: { par: null },
    verification: null,
    createdAt: "2026-09-01T10:05:00.000Z",
    updatedAt: "2026-09-01T10:05:00.000Z",
    ...overrides,
  };
}

// ── Picking ─────────────────────────────────────────────────────

let pickerRowSeq = 0;

/** An organization row as a picker lists it, pickable, with its key as its value. */
export function createPickerRow(overrides: Partial<PickerRow<string>> = {}): PickerRow<string> {
  pickerRowSeq++;
  const key = overrides.key ?? `org-${pickerRowSeq}`;
  return {
    key,
    kind: "organization",
    label: `Organization ${pickerRowSeq}`,
    person: null,
    identityLine: "Wageningen, The Netherlands",
    badges: [],
    unavailableReason: null,
    value: key,
    ...overrides,
  };
}

// ── Helpers ─────────────────────────────────────────────────────

/** Reset sequence counters, useful in beforeEach if deterministic IDs matter */
export function resetFactories() {
  experimentSeq = 0;
  transferSeq = 0;
  macroSeq = 0;
  protocolSeq = 0;
  workbookSeq = 0;
  vizSeq = 0;
  tableSeq = 0;
  placeSeq = 0;
  locationSeq = 0;
  dataTableSeq = 0;
  flowSeq = 0;
  exportSeq = 0;
  invitationSeq = 0;
  cellSeq = 0;
  versionSeq = 0;
  uploadSeq = 0;
  iotDeviceSeq = 0;
  dashboardSeq = 0;
  dashboardWidgetSeq = 0;
  grantSeq = 0;
  organizationSeq = 0;
  deviceGroupSeq = 0;
}

let deviceGroupSeq = 0;

export function createIotDeviceGroup(
  overrides: Partial<IotDeviceGroupListItem> = {},
): IotDeviceGroupListItem {
  deviceGroupSeq++;
  return {
    id: crypto.randomUUID(),
    name: `Group ${String(deviceGroupSeq)}`,
    description: null,
    organizationId: crypto.randomUUID(),
    visibility: "private",
    createdBy: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    memberCount: 0,
    ...overrides,
  };
}

export function createDeviceGroupDetail(
  overrides: Partial<IotDeviceGroupDetail> = {},
): IotDeviceGroupDetail {
  return {
    ...createIotDeviceGroup(),
    capabilities: createCapabilities(),
    ...overrides,
  };
}

export function createDeviceGroupMemberHealth(
  overrides: Partial<IotDeviceGroupMemberHealth> = {},
): IotDeviceGroupMemberHealth {
  return {
    deviceId: crypto.randomUUID(),
    name: null,
    serialNumber: "AA:BB:CC:DD",
    deviceType: "ambyte",
    connectivity: null,
    lastDataAt: null,
    ...overrides,
  };
}

export function createDeviceGroupMember(
  overrides: Partial<IotDeviceGroupMember> = {},
): IotDeviceGroupMember {
  return {
    deviceId: crypto.randomUUID(),
    name: null,
    serialNumber: "AA:BB:CC:DD",
    deviceType: "ambyte",
    status: "active",
    boundExperimentCount: 0,
    credentialsNotOnUnit: false,
    connected: null,
    lastSeenAt: null,
    addedAt: new Date().toISOString(),
    ...overrides,
  };
}
interface AmbitTraceFixture {
  schema: string;
  sensor_id: string;
  device: string;
  time: { duration_ms: number };
  series: Record<string, unknown>;
}

export function createAmbitTrace(overrides: Partial<AmbitTraceFixture> = {}): AmbitTraceFixture {
  return {
    schema: "ambit.trace/3",
    sensor_id: "fixture-sensor",
    device: "Test Ambit",
    time: { duration_ms: 300 },
    series: {
      fluo_630_signal: { u: "count", t0: 0, dt: 0.1, v: [120, 160, 140] },
      leaf_temp: { u: "Cel", t: [0.05, 0.25], v: [23.5, 23.7] },
    },
    ...overrides,
  };
}

let searchResultSeq = 0;

export function createSearchResult(overrides: Partial<SearchResult> = {}): SearchResult {
  searchResultSeq++;
  return {
    type: "experiment",
    id: crypto.randomUUID(),
    title: `Search result ${searchResultSeq}`,
    subtitle: null,
    meta: null,
    parent: null,
    ...overrides,
  };
}

let releaseNoteSeq = 0;

export function createReleaseNote(
  overrides: Partial<ComponentReleaseNoteFieldsFragment> = {},
): ComponentReleaseNoteFieldsFragment {
  releaseNoteSeq++;
  return {
    __typename: "ComponentReleaseNote",
    sys: { id: `release-note-${releaseNoteSeq}` },
    slug: `release-${releaseNoteSeq}`,
    title: `Release ${releaseNoteSeq}`,
    summary: null,
    category: null,
    surfaces: null,
    publishedAt: "2026-10-01T00:00:00.000Z",
    active: true,
    body: null,
    media: null,
    cta: null,
    seoFields: null,
    ...overrides,
  };
}
