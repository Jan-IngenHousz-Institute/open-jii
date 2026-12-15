import { headerFields, matchesProfile, runnable } from "@repo/multispeq-protocol/schedule";

import type { DeviceIdentity } from "../../core/families.ts";
import { MULTISPEQ_FRAMING } from "./config.ts";

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  const obj = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(obj)
      .sort()
      .map((key) => [key, canonical(obj[key])]),
  );
}

// Keep this candidate isolated until a matching instrument verifies the split parser.
export function candidateFrame(command: unknown, device: DeviceIdentity) {
  if (
    device.family !== "multispeq" ||
    !matchesProfile(device) ||
    !runnable(command) ||
    command.length !== 1
  )
    return;
  const set = command[0];
  if (!Array.isArray(set._protocol_set_) || Object.keys(set).some((k) => !headerFields.includes(k)))
    return;
  const ordered = Object.fromEntries(
    headerFields
      .filter((k) => Object.prototype.hasOwnProperty.call(set, k))
      .map((k) => [k, canonical(set[k])]),
  );
  const json = JSON.stringify([ordered]);
  if (
    json.split("_protocol_set_").length !== 2 ||
    json.split("protocol_id").length !== ("protocol_id" in set ? 2 : 1)
  )
    return;
  const frame = json + MULTISPEQ_FRAMING.LINE_ENDING;
  const bytes = new TextEncoder().encode(frame).length;
  const tokens = json.match(/"(?:\\.|[^"\\])*"|[[{]|[^\s,:[\]{}"]+/g)?.length ?? 0;
  if (bytes >= 10000 || tokens >= 1500) return;
  return { frame, bytes, tokens };
}
export function serializeMeasurement(command: object, verifiedTarget?: DeviceIdentity) {
  if (!verifiedTarget) return JSON.stringify(command) + MULTISPEQ_FRAMING.LINE_ENDING;
  const candidate = candidateFrame(command, verifiedTarget);
  if (!candidate) throw new Error("Cannot encode this protocol for the selected firmware");
  return candidate.frame;
}
