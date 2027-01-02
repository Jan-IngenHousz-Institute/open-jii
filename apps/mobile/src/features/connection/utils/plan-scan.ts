import { matchesProfile, schedule } from "@repo/multispeq-protocol/schedule";

export interface ScanTiming {
  totalMs: number;
  pulseMs: number;
  waitMs: number;
  illuminationMs: number;
  /** Some time in the protocol is unknown, so `totalMs` is a subtotal. */
  partial: boolean;
  /** The device is the version the schedule was checked against. */
  verified: boolean;
  /** The protocol waits for the clamp to open or close. */
  clamp: boolean;
}

/** How long a protocol takes on this device. Only a MultispeQ schedule can be read ahead. */
export function planScan(
  command: unknown,
  device: { family?: string; firmwareVersion?: string; raw?: Record<string, unknown> } | undefined,
): ScanTiming | undefined {
  if (device?.family !== "multispeq" || typeof command !== "object") return undefined;
  const plan = schedule(command);
  return {
    totalMs: plan.totalUs / 1000,
    pulseMs: plan.pulseUs / 1000,
    waitMs: plan.waitUs / 1000,
    illuminationMs: plan.illuminationUs / 1000,
    partial: plan.partial,
    verified: matchesProfile(device),
    clamp: plan.issues.some((i) => i.rule === "multispeq.clamp"),
  };
}
