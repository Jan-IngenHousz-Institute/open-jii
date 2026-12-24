/**
 * Readers of successful Ambyte replies. They run after the driver has ruled out a refusal: a reply
 * that does not say exactly what success says is unreadable, never a success.
 */
import type { AmbyteConsoleReply } from "./commands.ts";
import { AmbyteRefusal, AmbyteTransportError } from "./errors.ts";
import type {
  AmbyteClockReading,
  AmbyteIdentity,
  AmbyteScheduleSource,
  AmbyteServiceVersion,
  AmbyteStorage,
  AmbyteWifiReading,
} from "./interface.ts";
import {
  AMBYTE_SERVICE_REQUIRED_ACTIONS,
  hasExactKeys,
  isRecord,
  isStoreInstance,
  parseJson,
} from "./service-frame.ts";

const MAC = /^[0-9A-Fa-f]{2}(?::[0-9A-Fa-f]{2}){5}$/;
const SHA256 = /^[0-9a-fA-F]{64}$/;
const HEX16 = /^[0-9a-f]{16}$/;
const RTC_READING = /RTC:\s*(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\s*\((\d+)\)/;
const RTC_SET_CONFIRMATION = "RTC set";
const WIFI_LINE = /^ - Wi-Fi: (connected|disconnected) \(provisioned: (yes|no)\)$/;
const SCHEDULE_SOURCES: readonly AmbyteScheduleSource[] = [
  "NONE",
  "INSTALLED",
  "EMBEDDED_DEFAULT",
  "EMBEDDED_FALLBACK",
];

/** Version and bounds service v1 fixes, which a client checks rather than adapts to. */
const SERVICE_VERSION = 1;
const SERVICE_MAX_LINE = 248;
const SERVICE_CHUNK = 144;
const SERVICE_RESULT_SLOTS = 8;

function isScheduleSource(value: unknown): value is AmbyteScheduleSource {
  return SCHEDULE_SOURCES.some((source) => source === value);
}

/** Null, or a nonempty string; anything else voids the whole identity. */
function nullableText(record: Record<string, unknown>, key: string): string | null {
  if (!(key in record)) throw new AmbyteTransportError(`identity has no ${key}`);
  const value = record[key];
  if (value === null) return null;
  if (typeof value !== "string" || value === "") {
    throw new AmbyteTransportError(`identity ${key} is not a nonempty string or null`);
  }
  return value;
}

function isStorageFormat(value: unknown): value is number {
  return Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 31;
}

/** Firmware since the signed images declares its storage; a missing or null field declares none. */
function storageFrom(value: unknown): AmbyteStorage | null {
  if (value === undefined || value === null) return null;

  const { readable, written, fallback } = isRecord(value) ? value : {};
  const formats = Array.isArray(readable) ? readable.filter(isStorageFormat) : [];
  const isAscending = formats.every((format, index) => format > (formats[index - 1] ?? 0));
  const isWholeList = Array.isArray(readable) && formats.length === readable.length && isAscending;

  if (
    !isWholeList ||
    !isStorageFormat(written) ||
    !formats.includes(written) ||
    !isStorageFormat(fallback)
  ) {
    throw new AmbyteTransportError("identity has an invalid storage manifest");
  }
  return { readable: formats, written, fallback };
}

function identityFrom(record: Record<string, unknown>): AmbyteIdentity {
  if (record.contract !== 1) throw new AmbyteTransportError("unsupported identity contract");

  const mac = nullableText(record, "mac");
  if (mac !== null && !MAC.test(mac)) throw new AmbyteTransportError("identity has an invalid MAC");

  const schedule = record.schedule;
  if (!isRecord(schedule)) throw new AmbyteTransportError("identity has no schedule");
  const source = nullableText(schedule, "source");
  if (source !== null && !isScheduleSource(source)) {
    throw new AmbyteTransportError("identity has an invalid schedule source");
  }
  const sha256 = nullableText(schedule, "sha256");
  if (sha256 !== null && !SHA256.test(sha256)) {
    throw new AmbyteTransportError("identity has an invalid schedule digest");
  }

  const capabilities = record.capabilities;
  const isCapabilityList =
    Array.isArray(capabilities) &&
    capabilities.every((capability) => typeof capability === "string" && capability !== "") &&
    new Set(capabilities).size === capabilities.length;
  if (!isCapabilityList) throw new AmbyteTransportError("identity has invalid capabilities");

  return {
    mac: mac?.toUpperCase() ?? null,
    thingName: nullableText(record, "thing_name"),
    firmware: nullableText(record, "fw"),
    contract: 1,
    schedule: {
      source: isScheduleSource(source) ? source : null,
      sha256: sha256?.toLowerCase() ?? null,
      workbookVersionId: nullableText(schedule, "workbookVersionId"),
      scriptVersion: nullableText(schedule, "script_version"),
    },
    capabilities: capabilities.filter(
      (capability): capability is string => typeof capability === "string",
    ),
    storage: storageFrom(record.storage),
  };
}

/**
 * The first physical line that is one JSON object, from column zero to its closing brace, with
 * an integer `contract`. Logs, prompts and damaged lines are skipped, never repaired.
 */
export function readIdentityReply(reply: AmbyteConsoleReply): AmbyteIdentity {
  for (const line of reply.lines) {
    if (!line.startsWith("{") || !line.endsWith("}")) continue;

    const parsed = parseJson(line);
    if (!isRecord(parsed) || !Number.isInteger(parsed.contract)) continue;

    return identityFrom(parsed);
  }
  throw new AmbyteTransportError("identity returned no valid JSON response");
}

/** `RTC set; RTC: <UTC> (<epoch>)`: the set, then the unit's own readback. */
export function readRtcSetReply(reply: AmbyteConsoleReply): AmbyteClockReading {
  const text = reply.unitLines.join("\n");
  if (!text.includes(RTC_SET_CONFIRMATION)) throw new AmbyteRefusal("rtc set", "failed", text);

  const reading = RTC_READING.exec(text);
  if (!reading) throw new AmbyteTransportError(`rtc set confirmation not understood: ${text}`);

  const [, utc = "", epoch = ""] = reading;
  return { epochSeconds: Number.parseInt(epoch, 10), utc };
}

/**
 * ` - Wi-Fi: connected (provisioned: yes)`, one line among those `status` prints. A log line can
 * cut it in two, so a reply without it says nothing about the network.
 */
export function readStatusWifi(reply: AmbyteConsoleReply): AmbyteWifiReading | null {
  for (const line of reply.unitLines) {
    const reading = WIFI_LINE.exec(line);
    if (reading === null) continue;

    const [, link, provisioned] = reading;
    return { connected: link === "connected", provisioned: provisioned === "yes" };
  }
  return null;
}

export function readServiceVersion(response: Record<string, unknown>): AmbyteServiceVersion {
  const isVersionSchema = hasExactKeys(response, [
    "ok",
    "store",
    "service",
    "actions",
    "max_line",
    "chunk",
    "result_slots",
    "highest_id",
  ]);
  const { store, actions, highest_id: highestId } = response;
  const isActionList =
    Array.isArray(actions) &&
    actions.every((action) => typeof action === "string") &&
    new Set(actions).size === actions.length &&
    AMBYTE_SERVICE_REQUIRED_ACTIONS.every((action) => actions.includes(action));
  const isCompatible =
    isVersionSchema &&
    response.service === SERVICE_VERSION &&
    response.max_line === SERVICE_MAX_LINE &&
    response.chunk === SERVICE_CHUNK &&
    response.result_slots === SERVICE_RESULT_SLOTS &&
    typeof highestId === "string" &&
    HEX16.test(highestId);

  if (!isCompatible || !isActionList || !isStoreInstance(store) || typeof highestId !== "string") {
    throw new AmbyteTransportError(
      "Advertised service version, actions or bounds are incompatible",
    );
  }
  return {
    store,
    actions: actions.filter((action): action is string => typeof action === "string"),
    highestId,
  };
}

function readState(response: Record<string, unknown>, state: string, action: string): void {
  if (!hasExactKeys(response, ["ok", "store", "state"]) || response.state !== state) {
    throw new AmbyteTransportError(`Invalid ${action} response`);
  }
}

export function readServiceBound(response: Record<string, unknown>): void {
  readState(response, "bound", "svc.bind");
}

export function readServiceExit(response: Record<string, unknown>): void {
  readState(response, "exit", "svc.exit");
}
