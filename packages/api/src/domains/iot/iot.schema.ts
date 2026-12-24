import { z } from "zod";

import { zReasonRefusal } from "../../shared/errors.ts";
import { zListFilter, zListSort, zPaginated, zPaginationQuery } from "../../shared/listing.ts";
import { zResourceCapabilities } from "../authorization/capabilities.schema.ts";
import { zCommandFormat, zExperiment } from "../experiment/experiment.schema.ts";
import type { SensorFamily } from "../protocol/protocol.schema.ts";
import { zProtocolFamily, zSensorFamily } from "../protocol/protocol.schema.ts";

// --- Iot Credentials ---
export const zIotCredentials = z.object({
  accessKeyId: z.string().describe("AWS Access Key ID for temporary credentials"),
  secretAccessKey: z.string().describe("AWS Secret Access Key for temporary credentials"),
  sessionToken: z.string().describe("AWS Session Token for temporary credentials"),
  expiration: z.string().datetime().describe("ISO 8601 date string when credentials expire"),
});

export const zIotUploadUrlRequest = z.object({
  experimentId: z.string().guid().describe("UUID of the experiment to associate this upload with"),
});

export const zIotUploadUrl = z.object({
  uploadUrl: z.string().url().describe("Pre-signed S3 PutObject URL (valid for 15 minutes)"),
  key: z.string().describe("S3 object key where the payload will be stored"),
  expiresAt: z.string().datetime().describe("ISO 8601 date string when the upload URL expires"),
});

// --- IoT IotDevices ---
/**
 * Stored setup state. "active" is never rendered as a word: with a binding count
 * it reads as Provisioned or Onboarded, which is what `zIotDeviceRung` names.
 */
export const zIotDeviceStatus = z.enum(["registered", "active", "revoked", "retired"]);

/** What the status badge shows: the stored status resolved against the binding count. */
export const zIotDeviceRung = z.enum([
  "registered",
  "provisioned",
  "onboarded",
  "revoked",
  "retired",
]);

// A device's class shares the canonical sensor-family taxonomy and maps to the ingest topic sensorType.
export const zDeviceType = zSensorFamily;

// Families that register through the web flow and carry onboarding configs.
// Phones self-register through the ensure route and are rejected here at the
// contract, not in a use case.
export const zRegisterableDeviceType = zDeviceType.exclude(["mobile"]);

// Families that never connect to the broker themselves, so they hold no credentials.
export const zBrokerlessDeviceType = zDeviceType.extract(["minipar", "ambit", "multispeq"]);

export const zIotDevice = z.object({
  id: z.string().guid(),
  thingName: z.string(),
  // Null until credentials are first issued, which creates the thing under `thingName`.
  thingArn: z.string().nullable(),
  serialNumber: z.string(),
  name: z.string().nullable(),
  deviceType: zDeviceType,
  status: zIotDeviceStatus,
  certificateId: z.string().nullable(),
  certificateArn: z.string().nullable(),
  createdBy: z.string().guid(),
  organizationId: z.string().guid().nullable(),
  visibility: z.enum(["private", "public"]),
  /** When the device was marked as a unit the lab calibrates others against; null when unmarked. */
  benchReferenceAt: z.string().datetime().nullable(),
  benchReferenceBy: z.string().guid().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

/**
 * Broker connectivity from AWS Fleet Indexing. `lastSeenAt` is the timestamp of
 * the last connectivity state change (null when the thing was never indexed as
 * connected). The whole object is null when the index is unavailable or still
 * building; consumers render that as "unknown", never as an error.
 */
export const zDeviceConnectivity = z.object({
  connected: z.boolean(),
  lastSeenAt: z.string().datetime().nullable(),
});

// Only the list and detail routes carry connectivity; register/revoke keep the
// plain shape so their handlers never depend on the fleet index.
export const zIotDeviceWithConnectivity = zIotDevice.extend({
  connectivity: zDeviceConnectivity.nullable(),
  /** Experiments the device is bound to; with `status` it decides Provisioned versus Onboarded. */
  boundExperimentCount: z.number().int().nonnegative(),
});

export const zIotDeviceList = z.array(zIotDeviceWithConnectivity);

export const zIotDeviceSort = zListSort(z.enum(["name", "status", "family", "registered"]));

export const zBenchReferenceMark = z.enum(["marked", "unmarked"]);

export const zIotDeviceFilterQuery = z
  .object({
    search: z.string().optional(),
    status: zListFilter(zIotDeviceRung).optional(),
    family: zListFilter(zSensorFamily).optional(),
    benchReference: zListFilter(zBenchReferenceMark).optional(),
    sort: zIotDeviceSort.optional(),
  })
  .merge(zPaginationQuery);

export const zIotDeviceStatusCounts = z.record(zIotDeviceRung, z.number().int().nonnegative());

export const zIotDevicePaginatedList = zPaginated(zIotDeviceWithConnectivity).extend({
  statusCounts: zIotDeviceStatusCounts,
});

export const zIotDeviceListResponse = z.union([zIotDeviceList, zIotDevicePaginatedList]);

export type IotDeviceSort = z.infer<typeof zIotDeviceSort>;
export type BenchReferenceMark = z.infer<typeof zBenchReferenceMark>;
export type IotDeviceFilterQuery = z.infer<typeof zIotDeviceFilterQuery>;
export type IotDevicePaginatedList = z.infer<typeof zIotDevicePaginatedList>;
export type IotDeviceListResponse = z.infer<typeof zIotDeviceListResponse>;

/**
 * A single device plus the caller's effective capabilities on it. Only the detail
 * route returns this: capabilities cost one `can()` resolution per resource, so
 * the registry list stays plain `zIotDevice` rather than paying it per row.
 *
 * `canShare`/`canLeave` are what gate the device's Collaborators tab; `canManage`
 * is what the credentials surface and the danger zone hang on, since on a device
 * "manage" means issuing, rotating and revoking real AWS certificates.
 */
export const zIotDeviceDetail = zIotDeviceWithConnectivity.extend({
  /** Absent for a personal workspace, which is not a name anyone should be shown. */
  organizationName: z.string().nullish(),
  capabilities: zResourceCapabilities,
  credentialsNotOnUnit: z
    .boolean()
    .describe("The device's latest credentials write at a bench has not succeeded"),
  benchReferenceByName: z.string().optional(),
});

/**
 * A physical device identifier: a MAC, an eFuse id, an Android SSAID. Stored in
 * a text column, so the only real constraints are length and the AWS IoT
 * thing-attribute charset. Shared so the mobile and generic register paths
 * cannot drift apart on what a serial may look like.
 */
export const zDeviceSerialNumber = z
  .string()
  .min(1)
  .max(255)
  // AWS IoT thing-attribute values only allow this charset; anything else
  // would fail at CreateThing with an opaque 500.
  .regex(/^[a-zA-Z0-9_.,@/:#=[\]-]+$/, {
    message: "Only letters, numbers, and _ . , @ / : # = [ ] - are allowed",
  });

/** A serial as the registry compares it: letters and digits only, case ignored. */
export function normalizedSerial(serial: string): string {
  return serial.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Six bytes, compared without separators or letter case, as serials are. */
function isSixBytes(serial: string): boolean {
  return /^[0-9a-f]{12}$/.test(normalizedSerial(serial));
}

export function isMultispeqAddress(serial: string): boolean {
  return isSixBytes(serial);
}

/**
 * The normalized serials that all name one unit, the given spelling first. An Ambit prints its
 * address in its boot dump with the bytes in the opposite order from `INFO`, and may be
 * registered from either.
 */
export function serialSpellings(serial: string, family: SensorFamily): string[] {
  const normalized = normalizedSerial(serial);
  if (family !== "ambit" || !isSixBytes(serial)) {
    return [normalized];
  }

  const bytes = normalized.match(/../g) ?? [];
  return [normalized, bytes.reverse().join("")];
}

/**
 * Whether a family's devices may be registered under a serial its units cannot be held against,
 * as its units report their address. An Ambyte does too, but is left out: a group's bench offers
 * no Register while a unit may be such a device, so one typed serial would keep every new Ambyte
 * from being registered there.
 */
export function mayHoldUncomparableSerial(family: SensorFamily): boolean {
  return family === "minipar" || family === "ambit";
}

/** Whether a registered serial can be held against the one a unit reports. */
export function isComparableSerial(registered: string, family: SensorFamily): boolean {
  return !mayHoldUncomparableSerial(family) || isSixBytes(registered);
}

/** The four bytes of its address a MultispeQ reports over USB, never a registration key. */
export function isAddressPart(serial: string, family: SensorFamily): boolean {
  return family === "multispeq" && /^[0-9a-f]{8}$/.test(normalizedSerial(serial));
}

/**
 * Whether the four bytes a MultispeQ reports over USB are the first or the last four bytes of
 * a full address. Its firmware does not say which end they come from.
 */
export function multispeqAddressHolds(address: string, reported: string): boolean {
  const full = normalizedSerial(address);
  const part = normalizedSerial(reported);
  const holds = full.startsWith(part) || full.endsWith(part);
  return isAddressPart(reported, "multispeq") && holds;
}

/**
 * Whether the identifier a unit announced is the platform device's serial number. A MAC is
 * printed with or without separators and in either case, so both sides are reduced to
 * their alphanumerics before comparing. A MultispeQ over USB reports only four bytes of the
 * Bluetooth address it is registered under, which match at its first or last four bytes, and an
 * Ambit's address matches in either byte order.
 */
export function serialsMatch(reported: string, registered: string, family: SensorFamily): boolean {
  const held = normalizedSerial(registered);
  const isSameSerial = held.length > 0 && serialSpellings(reported, family).includes(held);
  const isHeldPart = family === "multispeq" && multispeqAddressHolds(registered, reported);
  return isSameSerial || isHeldPart;
}

/** A family whose firmware announces no identifier leaves the question open, rather than implying a match. */
export type UnitIdentity =
  | { kind: "unnamed" }
  /** It said who it is, and there was no expectation to hold it against. */
  | { kind: "reported"; serial: string }
  | { kind: "match"; serial: string }
  | { kind: "mismatch"; reported: string; expected: string }
  /** It said who it is, but its device was registered under a serial nothing it says can match. */
  | { kind: "uncomparable"; serial: string; expected: string };

export function identifyUnit(
  reported: string | undefined,
  expected: string | null,
  family: SensorFamily,
): UnitIdentity {
  if (reported === undefined || reported.trim() === "") {
    return { kind: "unnamed" };
  }
  // A bench takes whatever is put on it and works out afterwards which device that is, so
  // there is nothing for the unit to contradict.
  if (expected === null) {
    return { kind: "reported", serial: reported };
  }
  if (!isComparableSerial(expected, family)) {
    return { kind: "uncomparable", serial: reported, expected };
  }
  return serialsMatch(reported, expected, family)
    ? { kind: "match", serial: reported }
    : { kind: "mismatch", reported, expected };
}

/** What the unit called itself, whether or not that matched; nothing for a unit that named none. */
export function reportedSerialOf(unit: UnitIdentity | undefined): string | undefined {
  switch (unit?.kind) {
    case "reported":
    case "match":
    case "uncomparable":
      return unit.serial;
    case "mismatch":
      return unit.reported;
    default:
      return undefined;
  }
}

/**
 * Order two firmware versions, or null when either is not one. Devices report only the
 * numeric core, so a release suffix is not compared and a missing patch is zero.
 */
export function compareFirmwareVersions(a: string, b: string): number | null {
  const left = parseFirmwareVersion(a);
  const right = parseFirmwareVersion(b);
  if (!left || !right) {
    return null;
  }

  for (let index = 0; index < 3; index++) {
    if (left[index] !== right[index]) {
      return left[index] - right[index];
    }
  }
  return 0;
}

/**
 * Deliberately looser than the anchored version an author declares as a floor: this one reads
 * what a device reports, and a device may append a release suffix the numeric core does not carry.
 */
function parseFirmwareVersion(value: string): [number, number, number] | null {
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?/.exec(value.trim());
  if (!match) {
    return null;
  }
  const [, major, minor, patch = "0"] = match;
  return [Number(major), Number(minor), Number(patch)];
}

const MULTISPEQ_ADDRESS_MESSAGE =
  "A MultispeQ registers under its full Bluetooth address, six bytes such as A0:B1:C2:D3:E4:F5";

/** The register body's fields, for a form that words the MultispeQ refusal itself. */
export const zRegisterIotDeviceFields = z.object({
  serialNumber: zDeviceSerialNumber.describe("Physical device identifier, e.g. MAC address"),
  name: z.string().min(1).max(255).optional(),
  deviceType: zRegisterableDeviceType.describe(
    "IotDevice class, maps to the ingest topic sensorType",
  ),
  // Optional target organization to register the device into; defaults to the
  // creator's personal org. The caller must be a member of the given organization.
  organizationId: z.string().guid().optional(),
});

// A MultispeQ reports only four bytes of its address over USB, and four bytes are never a
// registration key.
export const zRegisterIotDeviceBody = zRegisterIotDeviceFields.superRefine((body, ctx) => {
  if (body.deviceType === "multispeq" && !isMultispeqAddress(body.serialNumber)) {
    ctx.addIssue({ code: "custom", path: ["serialNumber"], message: MULTISPEQ_ADDRESS_MESSAGE });
  }
});

export const zRegisterIotDeviceResponse = zIotDevice;

// A rename takes the name registration takes, required rather than optional.
export const zUpdateIotDeviceBody = zRegisterIotDeviceFields.pick({ name: true }).required();

// A unit as it reports itself. Serials compare without separators or letter case, so one
// without a letter or digit would match nothing.
export const zLookupIotDeviceQuery = z.object({
  deviceType: zDeviceType,
  serialNumber: zDeviceSerialNumber.regex(/[a-zA-Z0-9]/, {
    message: "A serial number needs at least one letter or number",
  }),
});

/** The device with that family and serial when the caller can see it, otherwise null. */
export const zLookupIotDeviceResponse = z.object({
  device: zIotDevice.nullable(),
  fits: z
    .array(zIotDevice)
    .optional()
    .describe(
      "Only for a MultispeQ asked by the four bytes it reports over USB, which never name one device: the MultispeQs the caller can see whose address holds them at one end. `device` is then null.",
    ),
  uncomparable: z
    .array(zIotDevice)
    .optional()
    .describe(
      "Only when no device matches and the family may hold a serial its units cannot be held against, such as a MiniPAR or an Ambit registered under anything but its MAC: the devices of that family the caller can see under such a serial, without the retired ones. Any of them may be the unit asked about.",
    ),
});

// Bulk registration: one hardware batch (single family), many serials. Grouping
// is optional and either joins an existing group or creates one around the batch.
export const zBulkRegisterIotDevicesBody = z
  .object({
    devices: z
      .array(zRegisterIotDeviceFields.pick({ serialNumber: true, name: true }))
      .min(1)
      .max(100)
      .refine(
        (devices) => new Set(devices.map((device) => device.serialNumber)).size === devices.length,
        { message: "Serial numbers must be unique within the batch" },
      ),
    deviceType: zRegisterableDeviceType,
    organizationId: z.string().guid().optional(),
    group: z
      .union([
        z.object({ groupId: z.string().guid() }),
        z.object({ name: z.string().trim().min(1).max(255) }),
      ])
      .optional(),
  })
  .superRefine((body, ctx) => {
    if (body.deviceType !== "multispeq") {
      return;
    }
    body.devices.forEach((device, index) => {
      if (!isMultispeqAddress(device.serialNumber)) {
        ctx.addIssue({
          code: "custom",
          path: ["devices", index, "serialNumber"],
          message: MULTISPEQ_ADDRESS_MESSAGE,
        });
      }
    });
  });

/** Per-serial outcome; the batch itself succeeds even when single rows fail. */
export const zBulkRegisteredIotDevice = z.object({
  serialNumber: z.string(),
  device: zIotDevice.nullable(),
  error: z.string().nullable(),
  // Set when the row's error is a refusal under a listed reason code.
  reason: zReasonRefusal.nullable(),
});

export const zBulkRegisterIotDevicesResult = z.object({
  devices: z.array(zBulkRegisteredIotDevice),
  groupId: z.string().guid().nullable(),
  groupError: z.string().nullable(),
});

// Silent per-phone self-registration: the app calls this on login with its
// persisted install UUID; the route is an idempotent ensure, not a create.
export const zEnsureMobileDeviceBody = z.object({
  // Not a uuid: this IS the serial, and phones report a hardware id (Android
  // SSAID) rather than a minted one. The uuid rule was an artefact of the app
  // generating uuidv4 install ids.
  installId: zDeviceSerialNumber.describe(
    "Stable per-device identifier reported by the phone; doubles as the serial",
  ),
  name: z.string().min(1).max(255).optional().describe("Device model, e.g. iPhone 15"),
});

export const zIotDevicePathParam = z.object({
  deviceId: z.string().guid().describe("ID of the device"),
});

// Show-once certificate bundle. Returned only at issuance/rotation and never
// persisted or retrievable again.
export const zIssueIotCredentialsResponse = z.object({
  certificateId: z.string(),
  certificateArn: z.string(),
  certificatePem: z.string(),
  publicKey: z.string(),
  privateKey: z.string(),
});

// --- Device onboarding ---
// Onboarding binds a device to experiments and hands the hardware its full
// desired state: broker endpoint plus, per experiment, the ingest topic prefix
// and the pinned workbook version to run.
export const zOnboardDeviceBody = z.object({
  experimentIds: z
    .array(z.string().guid())
    .max(100)
    .default([])
    .describe("Experiments to bind the device to. An empty list re-issues the config."),
  includeWorkbook: z
    .boolean()
    .default(true)
    .describe("When false, the config carries only the connection and topic contract."),
});

// The device-facing projection of a pinned workbook: only cells a headless
// device can act on, in cell order, with protocol code inlined so the config
// is executable without lookups.
export const zDeviceProcedureProtocol = z.object({
  type: z.literal("protocol"),
  protocolId: z.string().guid(),
  name: z.string().optional(),
  family: zProtocolFamily.optional(),
  code: z.unknown().describe("The protocol's executable code, snapshotted at workbook publish"),
});

export const zDeviceProcedureCommand = z.object({
  type: z.literal("command"),
  format: zCommandFormat,
  content: z.string(),
  name: z.string().optional(),
});

export const zDeviceAnswer = z.union([z.string(), z.array(z.string()), z.null()]);

export const zDeviceProcedureQuestion = z.object({
  type: z.literal("question"),
  id: z.string().describe("Workbook cell id; delivery-time answers key on it"),
  name: z.string().describe("Canonical column key the pipeline uses for this question"),
  kind: z.enum(["yes_no", "open_ended", "multi_choice", "number"]),
  text: z.string(),
  options: z.array(z.string()).optional(),
  required: z.boolean(),
  answer: zDeviceAnswer.describe(
    "Prefilled at delivery; the device attaches it to every measurement",
  ),
});

export const zDeviceProcedure = z.discriminatedUnion("type", [
  zDeviceProcedureProtocol,
  zDeviceProcedureCommand,
  zDeviceProcedureQuestion,
]);

export const zDeviceOnboardingExperiment = z.object({
  experimentId: z.string().guid(),
  experimentName: z.string(),
  topicPrefix: z
    .string()
    .describe(
      "Ingest topic prefix (experiment/data_ingest/v1/{experimentId}/{sensorType}); the device appends /{sensorVersion}/{sensorId} per measurement.",
    ),
  workbookVersion: z
    .number()
    .int()
    .positive()
    .nullable()
    .describe("Pinned workbook version the procedures were compiled from"),
  procedures: z.array(zDeviceProcedure),
});

export const zDeviceOnboardingConfig = z.object({
  thingName: z.string(),
  deviceType: zRegisterableDeviceType,
  endpoint: z.string().describe("MQTT broker host (AWS IoT ATS data endpoint)"),
  experiments: z.array(zDeviceOnboardingExperiment),
});

// --- Settings image ---
// The limits are the firmware's buffers: 32 bytes of network name, and a WPA passphrase of 8 to
// 63 printable characters or a 64-digit hex key. An empty password is an open network.
export const zWifiNetwork = z.object({
  ssid: z
    .string()
    .regex(/^\P{Cc}+$/u, { message: "A network name has no control characters" })
    .refine((ssid) => new TextEncoder().encode(ssid).length <= 32, {
      message: "A network name is at most 32 bytes",
    }),
  password: z.string().regex(/^(?:|[\x20-\x7e]{8,63}|[0-9a-fA-F]{64})$/, {
    message: "A password is empty, 8 to 63 printable characters, or 64 hex digits",
  }),
});

export const zIssueIotSettingsImageBody = z.object({
  experimentId: z.string().guid().describe("The experiment the device is onboarded to"),
  networks: z
    .array(zWifiNetwork)
    .min(1)
    .max(3)
    .describe("Wi-Fi networks in the order the unit tries them. Never stored."),
  timezone: z.string().min(1).max(47).describe("IANA time zone the unit keeps its clock in"),
  firmwareVersion: z
    .string()
    .regex(/^[\x21-\x7e]{1,63}$/)
    .describe("The release written with the image, or the running one when the image goes alone"),
});

// Returned once: the image holds the device's private key and Wi-Fi passwords, and the platform
// keeps neither.
export const zIotSettingsImage = z.object({
  thingName: z.string(),
  endpoint: z.string().describe("MQTT broker host the image points the device at"),
  networkCount: z
    .number()
    .int()
    .positive()
    .describe("How many of the networks sent the image holds, in their order"),
  offset: z.number().int().nonnegative().describe("Flash address the image is written at"),
  image: z.string().describe("The settings partition, base64"),
  credentialsWriteId: z
    .string()
    .guid()
    .describe("The credentials write this image starts, finished once it is on the unit"),
});

// The experiments a device serves, for the device-detail view.
export const zDeviceExperiment = zExperiment
  .pick({ id: true, name: true, status: true, organizationId: true })
  .extend({ addedAt: z.string().datetime() });

export const zDeviceExperimentList = z.array(zDeviceExperiment);

/**
 * Pipeline-computed last data arrival; lags by cadence. A null `lastDataAt`
 * means never landed only while `pipelineUnavailable` is false; a failed
 * lookup means unknown, and no device-health warning may fire on it.
 */
export const zIotDeviceActivity = z.object({
  lastDataAt: z.string().datetime().nullable(),
  pipelineUnavailable: z.boolean(),
});

// --- Device monitoring ---

export const zMonitoringBucket = z.enum(["hour", "day"]);

// The monitoring dashboard's range input: one query window plus its bucket.
export const zMonitoringRangeQuery = z
  .object({
    deviceId: z.string().guid(),
    from: z.string().datetime(),
    to: z.string().datetime(),
    bucket: zMonitoringBucket,
  })
  .refine((range) => new Date(range.from).getTime() < new Date(range.to).getTime(), {
    message: "from must be before to",
    path: ["from"],
  })
  // The UI presets top out at 30 days; an unbounded span would let one request
  // scan and return an arbitrarily large slice of the warehouse.
  .refine(
    (range) => new Date(range.to).getTime() - new Date(range.from).getTime() <= 31 * 86_400_000,
    { message: "range must not exceed 31 days", path: ["to"] },
  );

export const zDeviceLifecycleEvent = z.object({
  eventType: z.enum(["connected", "disconnected"]),
  eventTimestamp: z.string().datetime(),
  disconnectReason: z.string().nullable(),
  sessionIdentifier: z.string().nullable(),
});

/**
 * A connectivity session derived from paired lifecycle events, clamped to the
 * queried range. `openStart` marks a session already running at range start;
 * a null `end` marks one still running at range end.
 */
export const zDeviceSession = z.object({
  start: z.string().datetime(),
  end: z.string().datetime().nullable(),
  openStart: z.boolean(),
  durationSeconds: z.number(),
  disconnectReason: z.string().nullable(),
});

export const zDeviceThroughputBucket = z.object({
  bucketStart: z.string().datetime(),
  experimentId: z.string().guid().nullable(),
  count: z.number().int(),
});

export const zDeviceBatteryPoint = z.object({
  bucketStart: z.string().datetime(),
  averageBattery: z.number().nullable(),
});

// A device reports the workbook VERSION it ran, not a workbook id, so the
// owning workbook is resolved server-side; both fields are null when the
// registry does not know the version.
export const zWorkbookMixEntry = z.object({
  workbookVersionId: z.string().nullable(),
  workbookId: z.string().nullable(),
  workbookVersion: z.number().int().nullable(),
  count: z.number().int(),
});

export type WorkbookMixEntry = z.infer<typeof zWorkbookMixEntry>;

// Payload profile of a range. Protocol attribution only exists on legacy-topic rows.
export const zDevicePayloadStats = z.object({
  totalMeasurements: z.number().int(),
  withGps: z.number().int(),
  withBattery: z.number().int(),
  workbookRuns: z.number().int(),
  firmwareMix: z.array(z.object({ version: z.string().nullable(), count: z.number().int() })),
  protocolMix: z.array(z.object({ protocolId: z.string().nullable(), count: z.number().int() })),
  workbookMix: z.array(zWorkbookMixEntry),
  // Per macro run: a measurement can run several, so counts exceed totals.
  macroMix: z.array(z.object({ macroId: z.string().nullable(), count: z.number().int() })),
});

// One firmware run: ordered, and a version can reappear, so rollbacks are visible.
export const zDeviceFirmwareVersion = z.object({
  version: z.string().nullable(),
  firstSeen: z.string().datetime(),
  lastSeen: z.string().datetime(),
  count: z.number().int(),
});

/** One stored measurement, for the row-level table behind the aggregates. */
export const zDeviceMeasurement = z.object({
  timestamp: z.string().datetime(),
  experimentId: z.string().nullable(),
  protocolId: z.string().nullable(),
  workbookVersionId: z.string().nullable(),
  deviceVersion: z.string().nullable(),
  battery: z.number().nullable(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  /** The reading itself, as stored JSON; its shape is device-defined. */
  sample: z.string().nullable(),
});

// Firmware versions reported across the range, one row per distinct version.
export const zDeviceFirmwareHistory = z.object({
  versions: z.array(zDeviceFirmwareVersion),
});

// The monitoring dashboard's one-range response; queries run in parallel server-side.
export const zDeviceMonitoring = z.object({
  bucket: zMonitoringBucket,
  events: z.array(zDeviceLifecycleEvent),
  sessions: z.array(zDeviceSession),
  uptimePercent: z.number().nullable(),
  // True when the range held more events than the query cap; sessions and
  // uptime then cover only the returned window.
  truncated: z.boolean(),
  throughput: z.array(zDeviceThroughputBucket),
  battery: z.array(zDeviceBatteryPoint),
  payload: zDevicePayloadStats,
  firmwareHistory: z.array(zDeviceFirmwareVersion),
  recentMeasurements: z.array(zDeviceMeasurement),
});

/** One experiment the device's stored rows claim, day-resolution recency. */
export const zObservedExperiment = z.object({
  experimentId: z.string().guid().nullable(),
  count: z.number().int(),
  lastAt: z.string().datetime().nullable(),
});

// What the warehouse says a device fed, regardless of bindings. Phones never
// bind, so this is the only experiment record they have; for bound devices it
// is observation, not authorization.
export const zDeviceObservedExperiments = z.object({
  experiments: z.array(zObservedExperiment),
});

export const zObservedExperimentsQuery = z
  .object({
    deviceId: z.string().guid(),
    from: z.string().datetime(),
    to: z.string().datetime(),
  })
  .refine((range) => new Date(range.from).getTime() < new Date(range.to).getTime(), {
    message: "from must be before to",
    path: ["from"],
  })
  .refine(
    (range) => new Date(range.to).getTime() - new Date(range.from).getTime() <= 31 * 86_400_000,
    { message: "range must not exceed 31 days", path: ["to"] },
  );

// The fleet overview's window input: the device dashboard's range contract
// without a device address, since the scope is everything the caller can read.
export const zIotFleetMonitoringQuery = z
  .object({
    from: z.string().datetime(),
    to: z.string().datetime(),
    bucket: zMonitoringBucket,
  })
  .refine((range) => new Date(range.from).getTime() < new Date(range.to).getTime(), {
    message: "from must be before to",
    path: ["from"],
  })
  // The UI presets top out at 30 days; an unbounded span would let one request
  // scan and return an arbitrarily large slice of the warehouse.
  .refine(
    (range) => new Date(range.to).getTime() - new Date(range.from).getTime() <= 31 * 86_400_000,
    { message: "range must not exceed 31 days", path: ["to"] },
  );

/** A device's all-time last data arrival, fleet-addressed. */
export const zIotFleetDeviceActivity = z.object({
  deviceId: z.string().guid(),
  lastDataAt: z.string().datetime().nullable(),
});

/** One (bucket, device) measurement count aggregated across the fleet. */
export const zIotFleetThroughputBucket = z.object({
  bucketStart: z.string().datetime().nullable(),
  deviceId: z.string().guid().nullable(),
  count: z.number().int(),
});

/** A fleet device's broker lifecycle event inside the window. */
export const zIotFleetLifecycleEvent = z.object({
  deviceId: z.string().guid().nullable(),
  eventType: z.string().nullable(),
  eventTimestamp: z.string().datetime().nullable(),
  disconnectReason: z.string().nullable(),
});

// The devices overview's one orchestrated read. Identity and live connectivity
// stay on the list endpoint the page already holds; this carries only the
// warehouse facts, joined client-side by deviceId.
export const zIotFleetMonitoring = z.object({
  devices: z.array(zIotFleetDeviceActivity),
  throughput: z.array(zIotFleetThroughputBucket),
  events: z.array(zIotFleetLifecycleEvent),
  // Warehouse lookups failed: facts degrade to unknown, never to "silent".
  pipelineUnavailable: z.boolean(),
});

// --- Inferred types ---
export type OnboardDeviceBody = z.infer<typeof zOnboardDeviceBody>;
export type DeviceProcedure = z.infer<typeof zDeviceProcedure>;
export type DeviceAnswer = z.infer<typeof zDeviceAnswer>;
export type DeviceOnboardingExperiment = z.infer<typeof zDeviceOnboardingExperiment>;
export type DeviceOnboardingConfig = z.infer<typeof zDeviceOnboardingConfig>;
export type WifiNetwork = z.infer<typeof zWifiNetwork>;
export type IssueIotSettingsImageBody = z.infer<typeof zIssueIotSettingsImageBody>;
export type IotSettingsImage = z.infer<typeof zIotSettingsImage>;
export type DeviceExperiment = z.infer<typeof zDeviceExperiment>;
export type DeviceExperimentList = z.infer<typeof zDeviceExperimentList>;
export type IotCredentials = z.infer<typeof zIotCredentials>;
export type IotUploadUrlRequest = z.infer<typeof zIotUploadUrlRequest>;
export type IotUploadUrl = z.infer<typeof zIotUploadUrl>;
export type IotDeviceStatus = z.infer<typeof zIotDeviceStatus>;
export type IotDeviceRung = z.infer<typeof zIotDeviceRung>;
export type IotDevice = z.infer<typeof zIotDevice>;
export type DeviceConnectivity = z.infer<typeof zDeviceConnectivity>;
export type MonitoringBucket = z.infer<typeof zMonitoringBucket>;
export type DeviceLifecycleEvent = z.infer<typeof zDeviceLifecycleEvent>;
export type DeviceSession = z.infer<typeof zDeviceSession>;
export type DeviceThroughputBucket = z.infer<typeof zDeviceThroughputBucket>;
export type DeviceBatteryPoint = z.infer<typeof zDeviceBatteryPoint>;
export type DevicePayloadStats = z.infer<typeof zDevicePayloadStats>;
export type DeviceFirmwareVersion = z.infer<typeof zDeviceFirmwareVersion>;
export type DeviceFirmwareHistory = z.infer<typeof zDeviceFirmwareHistory>;
export type DeviceMeasurement = z.infer<typeof zDeviceMeasurement>;
export type DeviceMonitoring = z.infer<typeof zDeviceMonitoring>;
export type IotFleetMonitoringQuery = z.infer<typeof zIotFleetMonitoringQuery>;
export type IotFleetDeviceActivity = z.infer<typeof zIotFleetDeviceActivity>;
export type IotFleetThroughputBucket = z.infer<typeof zIotFleetThroughputBucket>;
export type IotFleetLifecycleEvent = z.infer<typeof zIotFleetLifecycleEvent>;
export type IotFleetMonitoring = z.infer<typeof zIotFleetMonitoring>;
export type ObservedExperiment = z.infer<typeof zObservedExperiment>;
export type DeviceObservedExperiments = z.infer<typeof zDeviceObservedExperiments>;
export type IotDeviceWithConnectivity = z.infer<typeof zIotDeviceWithConnectivity>;
export type IotDeviceActivity = z.infer<typeof zIotDeviceActivity>;
export type IotDeviceDetail = z.infer<typeof zIotDeviceDetail>;
export type IotDeviceList = z.infer<typeof zIotDeviceList>;
export type RegisterIotDeviceBody = z.infer<typeof zRegisterIotDeviceBody>;
export type LookupIotDeviceQuery = z.infer<typeof zLookupIotDeviceQuery>;
export type LookupIotDeviceResponse = z.infer<typeof zLookupIotDeviceResponse>;
export type UpdateIotDeviceBody = z.infer<typeof zUpdateIotDeviceBody>;
export type BulkRegisterIotDevicesBody = z.infer<typeof zBulkRegisterIotDevicesBody>;
export type BulkRegisteredIotDevice = z.infer<typeof zBulkRegisteredIotDevice>;
export type BulkRegisterIotDevicesResult = z.infer<typeof zBulkRegisterIotDevicesResult>;
export type EnsureMobileDeviceBody = z.infer<typeof zEnsureMobileDeviceBody>;
export type IotDevicePathParam = z.infer<typeof zIotDevicePathParam>;
export type IssueIotCredentialsResponse = z.infer<typeof zIssueIotCredentialsResponse>;
