import { z } from "zod";
export const roles = ["user", "admin"] as const;
export type Role = (typeof roles)[number];
const profileSchema = z.object({
	sub: z.string().min(1),
	email: z.email(),
	name: z.string().optional(),
	email_verified: z.boolean().optional(),
	orgs: z
		.array(
			z.union([
				z.string(),
				z.object({ id: z.string().min(1) }).transform((org) => org.id),
			]),
		)
		.default([]),
	registered: z.boolean().optional(),
	picture: z.string().optional(),
});
export function admittedProfile(input: unknown, requiredOrg: string) {
	const profile = profileSchema.parse(input);
	if (requiredOrg && !profile.orgs.includes(requiredOrg))
		throw new Error(
			"Institute organization membership is required to use the asset register.",
		);
	return { ...profile, name: profile.name || profile.email };
}
export function bootstrapRole(
	email: string,
	emails: string,
	providerEmailVerified: boolean,
): Role {
	if (!providerEmailVerified) return "user";
	return emails
		.split(",")
		.map((value) => value.trim().toLowerCase())
		.filter(Boolean)
		.includes(email.toLowerCase())
		? "admin"
		: "user";
}
export function isAdministrator(role: string | null | undefined) {
	return !!role?.split(",").includes("admin");
}
// The saved admin role grants administration only with a live membership proof.
export function withoutAdministration(role: string | null | undefined) {
	const rest = (role ?? "")
		.split(",")
		.filter((value) => value && value !== "admin");
	return rest.length ? rest.join(",") : "user";
}
export function requireRole(actual: string | null | undefined, required: Role) {
	if (!actual || (required === "admin" && !actual.split(",").includes("admin")))
		throw new Error(`${required} access is required`);
}
export function safeReturnTo(value: unknown): string {
	if (
		typeof value !== "string" ||
		!value.startsWith("/") ||
		value.startsWith("//") ||
		// biome-ignore lint/suspicious/noControlCharactersInRegex: Reject control bytes before browser URL normalization.
		/[\\\u0000-\u0020\u007f]/.test(value)
	)
		return "/";
	return value;
}

// Older sign-in links used "/" for the overview. Public root and sign-in routes
// cannot serve as the default return to the app.
export function loginDestination(value: unknown): string {
	const target = safeReturnTo(value);
	const path = new URL(target, "https://lab.invalid").pathname;
	if (
		path === "/" ||
		path.startsWith("//") ||
		/^\/(login|api|ingest)(\/|$)/i.test(path)
	)
		return "/dashboard";
	return target;
}

export const accessStatuses = [
	"pending",
	"approved",
	"rejected",
	"revoked",
] as const;
export function requireApproved(status: string | null | undefined) {
	if (status !== "approved")
		throw new Error("Register access requires approval");
}
