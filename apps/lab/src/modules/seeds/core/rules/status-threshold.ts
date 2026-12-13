import { formatSeedAmount, parseSeedAmount } from "./seed-amount.ts";
import type { SeedStockUnit } from "./seed-amount.ts";
import { storedSeedStatusAmount } from "./status.ts";

export const storedStockThreshold = (value: string | null, unit: SeedStockUnit) =>
  value === null ? null : formatSeedAmount(storedSeedStatusAmount(value, unit), unit);

export const inputStockThreshold = (value: string | null, unit: SeedStockUnit) =>
  value === null ? null : formatSeedAmount(parseSeedAmount(value, unit), unit);
