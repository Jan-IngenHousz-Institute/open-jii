import { SeedError } from "../models/seed-error";
import {
	formatSeedAmount,
	parseSeedAmount,
	type SeedStockUnit,
} from "./seed-amount";

export function trialStockUnit(value: string): SeedStockUnit {
	if (value !== "grams" && value !== "seeds")
		throw new SeedError("Check the stock unit");
	return value;
}

// numeric(20,3) returns e.g. "10.000" even for whole seed counts. Convert
// stored values through the shared thousandths parser, then format for the unit;
// user input still uses the stricter whole-seeds grammar.
export function storedTrialAmount(value: string, stockUnit: string) {
	return formatSeedAmount(
		parseSeedAmount(value, "grams"),
		trialStockUnit(stockUnit),
	);
}
