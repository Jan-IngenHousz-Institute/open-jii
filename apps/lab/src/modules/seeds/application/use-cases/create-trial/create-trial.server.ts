import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Database } from "../../../../../db/client.server";
import * as s from "../../../../../db/schema";
import { createSeedTrialInput } from "../../../core/models/trials";
import { seedTrialInput } from "../../../core/rules/trial-input";
import { allocateSeedCode } from "../../../infrastructure/repositories/seed-codes.repository.server";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server";
import type { SeedAuthorization } from "../../services/seed-authorization.server";
import { runSeedCommand } from "../../services/seed-command.server";
import { seedWrite } from "../../services/seed-store.server";
import { trialOwnerFields } from "../../services/trials.server";

export function createTrial(
	db: Database,
	authorize: SeedAuthorization,
	raw: unknown,
) {
	return seedWrite(db, authorize, async (tx, scope) => {
		const { requestId, ...payload } = seedTrialInput(createSeedTrialInput, raw);
		return runSeedCommand(
			tx,
			scope,
			{ requestId, kind: "trial_created", payload },
			async () => {
				const trialId = randomUUID();
				return {
					result: { trialId },
					apply: async () => {
						const code = await allocateSeedCode(tx, scope, {
							kind: "trial",
							prefix: "T",
							exists: async (candidate) =>
								!!(
									await tx
										.select({ id: s.seedTrials.id })
										.from(s.seedTrials)
										.where(
											seedWhere(
												scope,
												s.seedTrials,
												eq(s.seedTrials.code, candidate),
											),
										)
								)[0],
						});
						await tx.insert(s.seedTrials).values({
							...trialOwnerFields(scope),
							id: trialId,
							code,
							...payload,
						});
						await tx.insert(s.seedEvents).values({
							...trialOwnerFields(scope),
							kind: "trial_created",
							payload: { trialId },
						});
					},
				};
			},
		);
	});
}
