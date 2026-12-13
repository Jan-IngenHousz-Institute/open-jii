import type { z } from "zod";
import { SeedError } from "../models/seed-error.ts";

export function seedTrialInput<T>(schema: z.ZodType<T>, value: unknown): T {
	const parsed = schema.safeParse(value);
	if (!parsed.success)
		throw new SeedError(
			"Check the trial fields, plot labels, amounts and dates.",
		);
	return parsed.data;
}
