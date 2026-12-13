import {
	formatSeedAmount,
	parseSeedAmount,
	type SeedStockUnit,
} from "./seed-amount";
import { storedSeedStatusAmount } from "./status";

export const storedStockThreshold = (
	value: string | null,
	unit: SeedStockUnit,
) =>
	value === null
		? null
		: formatSeedAmount(storedSeedStatusAmount(value, unit), unit);

export const inputStockThreshold = (
	value: string | null,
	unit: SeedStockUnit,
) =>
	value === null ? null : formatSeedAmount(parseSeedAmount(value, unit), unit);
