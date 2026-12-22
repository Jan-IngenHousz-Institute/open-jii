/**
 * Framed service v1: `<8 hex correlation> <body>*<8 hex CRC-32>\n`, the CRC being IEEE/zlib
 * CRC-32 over everything before the `*`, as the contract's "Clients and exact framing examples"
 * show.
 */
import { AMBYTE_FRAMING } from "./config.ts";

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let crc = index;
  for (let bit = 0; bit < 8; bit++) {
    crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return crc >>> 0;
});

const encoder = new TextEncoder();

export function crc32(text: string): number {
  let crc = 0xffffffff;
  for (const byte of encoder.encode(text)) {
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function hex8(value: number): string {
  return value.toString(16).padStart(8, "0");
}

/** What `svc.version` must advertise before a client trusts the service. */
export const AMBYTE_SERVICE_REQUIRED_ACTIONS: readonly string[] = [
  "svc.version",
  "svc.bind",
  "svc.result",
  "svc.stats",
  "schedule.begin",
  "p",
  "schedule.commit",
  "svc.abort",
  "svc.wifi.join",
  "svc.wifi.status",
  "svc.exit",
];

/** Every reason the service sends; any other string is not a service response. */
export const AMBYTE_SERVICE_REASONS: readonly string[] = [
  "bad_frame",
  "bad_crc",
  "line_too_long",
  "frame_timeout",
  "session_timeout",
  "invalid_args",
  "unsupported",
  "not_found",
  "expired",
  "request_conflict",
  "busy",
  "booting",
  "id_exhausted",
  "no_space",
  "storage_error",
  "corrupt_store",
  "chunk_crc",
  "offset_conflict",
  "offset_gap",
  "size_limit",
  "incomplete",
  "checksum_mismatch",
  "compile_failed",
  "activation_unverified",
  "aborted",
  "commit_started",
  "interrupted",
  "wifi_auth_rejected",
  "wifi_timeout",
  "wifi_failed",
  "wifi_not_retrying",
  "wifi_driver_unresolved",
  "wifi_invalid_credentials",
  "wifi_unavailable",
  "mode_required",
  "rx_overrun",
  "store_changed",
  "not_bound",
  "operation_complete",
  "invalid_sequence",
  "workbook_mismatch",
  "already_active",
  "unprovable",
  "snapshot_expired",
  "sensors_unavailable",
  "no_memory",
];

const MAX_CORRELATION = 0xffffffff;
const STORE = /^[0-9a-f]{16}$/;
/** Only whole ordinary console lines read as plain, never a prompt inside a damaged frame. */
const PLAIN_LINE = /^(?:ambyte> ?|Unrecognized command|svc)(?:\r?\n)?$/;
const FRAME = /^([0-9a-f]{8}) (.{1,1024})\*([0-9a-f]{8})\n$/;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A store instance: 16 lowercase hex digits, never all zero. */
export function isStoreInstance(value: unknown): value is string {
  return typeof value === "string" && STORE.test(value) && value !== "0".repeat(16);
}

/** Exactly these keys: a response with a missing or an extra key is not the contract's. */
export function hasExactKeys(
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean {
  const keys = Object.keys(value);
  const isRequiredPresent = required.every((key) => keys.includes(key));
  const isEveryKeyKnown = keys.every((key) => required.includes(key) || optional.includes(key));
  return isRequiredPresent && isEveryKeyKnown;
}

/** The parsed value, or undefined for text that is not JSON (JSON itself has no undefined). */
export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Every service response carries a boolean `ok` and a `store` that is an instance or null. */
function isEnvelope(value: unknown): value is Record<string, unknown> {
  return (
    isRecord(value) &&
    typeof value.ok === "boolean" &&
    "store" in value &&
    (value.store === null || isStoreInstance(value.store))
  );
}

/** One request line, or null when the body is not printable ASCII or the line is too long. */
export function encodeServiceFrame(correlation: number, body: string): string | null {
  const isCorrelation =
    Number.isInteger(correlation) && correlation >= 1 && correlation <= MAX_CORRELATION;
  const isPrintableAscii = [...body].every((c) => c >= " " && c <= "~");
  if (!isCorrelation || !isPrintableAscii) return null;

  const prefix = `${hex8(correlation)} ${body}`;
  const line = `${prefix}*${hex8(crc32(prefix))}${AMBYTE_FRAMING.SERVICE_LINE_ENDING}`;
  return line.length > AMBYTE_FRAMING.SERVICE_LINE_MAX ? null : line;
}

export type DecodedServiceLine =
  | { kind: "plain" }
  | { kind: "invalid"; problem: string }
  | { kind: "frame"; correlation: number; body: Record<string, unknown> };

/** Framing and CRC are checked before the JSON is read; nothing is salvaged from a damaged line. */
export function decodeServiceFrame(line: string): DecodedServiceLine {
  if (PLAIN_LINE.test(line)) return { kind: "plain" };

  const isTooLong = encoder.encode(line).length > AMBYTE_FRAMING.SERVICE_FRAME_MAX;
  const isBadBoundary = !line.endsWith("\n") || line.includes("\r") || line.includes("\0");
  if (isTooLong || isBadBoundary) return { kind: "invalid", problem: "frame boundary" };

  const match = FRAME.exec(line);
  if (!match) return { kind: "invalid", problem: "frame" };

  const [, correlation = "", json = "", crc = ""] = match;
  if (crc32(line.slice(0, -10)) !== Number.parseInt(crc, 16)) {
    return { kind: "invalid", problem: "checksum" };
  }

  const body = parseJson(json);
  if (!isEnvelope(body)) return { kind: "invalid", problem: "envelope" };

  return { kind: "frame", correlation: Number.parseInt(correlation, 16), body };
}
