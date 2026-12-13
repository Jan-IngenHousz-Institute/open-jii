import {
	formatSeedAmount,
	parseSeedAmount,
	type SeedStockUnit,
} from "./seed-amount";

export function harvestOpeningAmount(
	value: string | null,
	stockUnit: SeedStockUnit,
) {
	return value === null || value.trim() === ""
		? null
		: formatSeedAmount(parseSeedAmount(value.trim(), stockUnit), stockUnit);
}
