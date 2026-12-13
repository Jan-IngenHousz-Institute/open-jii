import { expect, it } from "vitest";
import { termsAcceptanceRequired } from "./terms-policy.server.ts";

it.each([
	undefined,
	"",
	"true",
	"FALSE",
	"0",
	"typo",
])("keeps the gate enabled for %s", (value) => {
	expect(termsAcceptanceRequired({ TERMS_ACCEPTANCE_REQUIRED: value })).toBe(
		true,
	);
});
it("requires explicit false to disable the gate", () => {
	expect(termsAcceptanceRequired({ TERMS_ACCEPTANCE_REQUIRED: "false" })).toBe(
		false,
	);
});
