import type { Database } from "../../../../../db/client.server";
import * as s from "../../../../../db/schema";
import {
	type CreateSeedGenotype,
	createSeedGenotypeSchema,
} from "../../../core/models/registration";
import { registrationPayloadHash } from "../../../core/rules/registration-payload";
import { createSeedGenotypeRecord } from "../../services/genotype-record.server";
import {
	priorCommand,
	registrationOwnerFields,
} from "../../services/registration.server";
import type { SeedAuthorization } from "../../services/seed-authorization.server";
import { seedWrite } from "../../services/seed-store.server";

export async function registerGenotype(
	db: Database,
	authorize: SeedAuthorization,
	input: CreateSeedGenotype,
) {
	const data = createSeedGenotypeSchema.parse(input);
	return seedWrite(db, authorize, async (tx, scope) => {
		const payloadHash = registrationPayloadHash(data);
		const prior = await priorCommand(
			tx,
			scope,
			data.requestId,
			"genotype_create",
			payloadHash,
		);
		if (prior) return { id: String(prior.id), code: String(prior.code) };
		const { requestId: _, ...fields } = data;
		const record = await createSeedGenotypeRecord(tx, scope, fields);
		const result = { id: record.id, code: record.code };
		await tx.insert(s.seedEvents).values({
			...registrationOwnerFields(scope),
			kind: "genotype_created",
			payload: { genotypeId: record.id },
		});
		await tx.insert(s.seedCommands).values({
			...registrationOwnerFields(scope),
			requestId: data.requestId,
			kind: "genotype_create",
			payloadHash,
			result,
		});
		return result;
	});
}
