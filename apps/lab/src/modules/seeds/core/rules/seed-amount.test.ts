import { expect, it } from "vitest";
import { formatSeedAmount, parseSeedAmount } from "./seed-amount.ts";

it("keeps seed stock exact at thousandths and the numeric precision boundary", () => {
	expect(parseSeedAmount("1.251", "grams")).toBe(1251n);
	expect(parseSeedAmount("2", "seeds")).toBe(2000n);
	expect(parseSeedAmount("99999999999999999.999", "grams")).toBe(
		99999999999999999999n,
	);
	expect(formatSeedAmount(1250n, "grams")).toBe("1.25");
	expect(formatSeedAmount(2000n, "seeds")).toBe("2");
	expect(formatSeedAmount(0n, "grams")).toBe("0");
	for (const amount of [
		"-1",
		"1e3",
		" 1",
		"1.2345",
		"NaN",
		"",
		"100000000000000000",
	]) {
		expect(() => parseSeedAmount(amount, "grams")).toThrow();
	}
	expect(() => parseSeedAmount("1.1", "seeds")).toThrow();
	expect(() => formatSeedAmount(1001n, "seeds")).toThrow();
});
