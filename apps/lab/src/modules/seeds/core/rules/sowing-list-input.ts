import { SeedError } from "../models/seed-error.ts";
import { sowingListInput } from "../models/sowing-list.ts";

export function parseSowingListInput(value: unknown) {
	const result = sowingListInput.safeParse(value);
	if (!result.success)
		throw new SeedError(
			"Choose a trial, a UTC sowing date and a CSV of at most 200 KB.",
		);
	return result.data;
}
