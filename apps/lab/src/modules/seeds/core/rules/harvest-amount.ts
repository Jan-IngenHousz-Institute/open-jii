import { formatSeedAmount, parseSeedAmount } from "./seed-amount.ts";
import type { SeedStockUnit } from "./seed-amount.ts";

export function harvestOpeningAmount(value: string | null, stockUnit: SeedStockUnit) {
  return value === null || value.trim() === ""
    ? null
    : formatSeedAmount(parseSeedAmount(value.trim(), stockUnit), stockUnit);
}
