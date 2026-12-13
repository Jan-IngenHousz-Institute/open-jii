import { SeedError } from "../models/seed-error.ts";

export type SeedStockUnit = "grams" | "seeds";
const maxAmount = 99_999_999_999_999_999_999n;

export function parseSeedAmount(value: string, unit: SeedStockUnit): bigint {
  if (
    typeof value !== "string" ||
    value.length > 24 ||
    !(unit === "seeds" ? /^(0|[1-9]\d*)$/ : /^(0|[1-9]\d*)(\.\d{1,3})?$/).test(value)
  )
    throw new SeedError(
      unit === "seeds"
        ? "Enter a whole number of seeds"
        : "Enter grams with at most three decimal places",
    );
  const [whole, fraction = ""] = value.split(".");
  const amount = BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, "0"));
  if (amount > maxAmount) throw new SeedError("Seed amount is too large");
  return amount;
}

export function formatSeedAmount(value: bigint, unit: SeedStockUnit): string {
  if (value < 0n || value > maxAmount || (unit === "seeds" && value % 1000n !== 0n))
    throw new SeedError("Invalid seed amount");
  const whole = value / 1000n;
  const fraction = (value % 1000n).toString().padStart(3, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

export function storedStockUnit(value: string): SeedStockUnit {
  if (value !== "grams" && value !== "seeds") throw new SeedError("Invalid seed stock unit");
  return value;
}
export function storedSeedAmount(value: string, unit: SeedStockUnit) {
  const amount = parseSeedAmount(value, "grams");
  formatSeedAmount(amount, unit);
  return amount;
}
