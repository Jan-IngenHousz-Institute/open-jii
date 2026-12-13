import { z } from "zod";
import { loginDestination } from "./auth-policy.ts";

export const termsReturnSearch = z.object({
	redirect: z.unknown().optional().transform(loginDestination),
});
export function termsLoginReturn(value: string) {
	const target = loginDestination(value);
	return target === "/dashboard"
		? "/terms"
		: `/terms?${new URLSearchParams({ redirect: target })}`;
}
