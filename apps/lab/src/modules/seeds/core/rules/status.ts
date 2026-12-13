import { SeedError } from "../models/seed-error.ts";
import type {
  SeedLotStockProjection,
  SeedPacketBalance,
  SeedThresholdDefaults,
} from "../models/status.ts";
import { formatSeedAmount, parseSeedAmount } from "./seed-amount.ts";
import type { SeedStockUnit } from "./seed-amount.ts";

export function seedStatusUnit(value: string): SeedStockUnit {
  if (value !== "grams" && value !== "seeds") throw new SeedError("Invalid seed stock unit");
  return value;
}

export function storedSeedStatusAmount(value: string, unit: SeedStockUnit) {
  const amount = parseSeedAmount(value, "grams");
  formatSeedAmount(amount, unit);
  return amount;
}

// A sum may exceed the precision of one packet. Inputs still pass the shared
// bounded stock parser; the aggregate remains exact and is never persisted.
function formatTotal(amount: bigint) {
  const digits = amount.toString().padStart(4, "0");
  const whole = digits.slice(0, -3);
  const fraction = digits.slice(-3).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}

export function deriveSeedLotStock(
  packets: readonly SeedPacketBalance[],
  override: string | null,
  defaults: SeedThresholdDefaults,
): SeedLotStockProjection {
  const unknown = {
    unit: null,
    balance: null,
    attention: "unknown",
    threshold: null,
    thresholdSource: "none",
    thresholdEditable: false,
  } as const;
  if (!packets.length) return { ...unknown, unknownReason: "no_packets" };
  const unit = seedStatusUnit(packets[0].stockUnit);
  if (packets.some((packet) => seedStatusUnit(packet.stockUnit) !== unit))
    return { ...unknown, unknownReason: "mixed_units" };
  const thresholdValue = override ?? defaults[unit];
  const threshold = thresholdValue === null ? null : storedSeedStatusAmount(thresholdValue, unit);
  const amount = packets.some((packet) => packet.balance === null)
    ? null
    : packets.reduce(
        (total, packet) => total + storedSeedStatusAmount(packet.balance ?? "0", unit),
        0n,
      );
  return {
    unit,
    balance: amount === null ? null : formatTotal(amount),
    attention:
      amount === null
        ? "unknown"
        : amount === 0n
          ? "used_up"
          : threshold !== null && amount <= threshold
            ? "low"
            : "normal",
    threshold: threshold === null ? null : formatSeedAmount(threshold, unit),
    thresholdSource: override !== null ? "lot" : threshold !== null ? "collection" : "none",
    thresholdEditable: true,
    unknownReason: amount === null ? "unknown_balance" : null,
  };
}
