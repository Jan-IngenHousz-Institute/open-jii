import { and, eq } from "drizzle-orm";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import { TERMS_VERSION } from "../../core/models/terms-version.ts";
import { termsAcceptanceRequired } from "../../core/rules/terms-policy.server.ts";

export async function needsTermsAcceptance(
	db: Pick<Database, "select">,
	userId: string,
	environment: Record<string, string | undefined> = process.env,
) {
	return (
		termsAcceptanceRequired(environment) &&
		!(await hasAcceptedTerms(db, userId))
	);
}

export async function hasAcceptedTerms(
	db: Pick<Database, "select">,
	userId: string,
) {
	const [row] = await db
		.select({ version: s.termsAcceptances.version })
		.from(s.termsAcceptances)
		.where(
			and(
				eq(s.termsAcceptances.userId, userId),
				eq(s.termsAcceptances.version, TERMS_VERSION),
			),
		);
	return !!row;
}
export async function requireTerms(
	db: Pick<Database, "select">,
	userId: string,
	environment: Record<string, string | undefined> = process.env,
) {
	if (await needsTermsAcceptance(db, userId, environment))
		throw new Error("Accept the current terms before using the register");
}
