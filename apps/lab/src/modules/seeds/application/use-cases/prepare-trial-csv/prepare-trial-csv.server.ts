import { randomUUID } from "node:crypto";
import type { Database } from "../../../../../db/client.server";
import * as s from "../../../../../db/schema";
import { prepareSeedTrialCsvInput } from "../../../core/models/trial-export";
import { seedHarvestInput } from "../../../core/rules/harvest-input";
import { seedTrialCsv } from "../../../infrastructure/adapters/trial-csv.server";
import type { SeedAuthorization } from "../../services/seed-authorization.server";
import {
	runSeedCommand,
	SeedCommandConflict,
} from "../../services/seed-command.server";
import { seedWrite } from "../../services/seed-store.server";
import { projectSeedTrialCsv } from "../../services/trial-export.server";

export function prepareTrialCsv(
	db: Database,
	authorize: SeedAuthorization,
	raw: unknown,
	writeCsv = seedTrialCsv,
) {
	return seedWrite(db, authorize, async (tx, scope) => {
		const { requestId, trialId } = seedHarvestInput(
			prepareSeedTrialCsvInput,
			raw,
		);
		let csv: string | undefined;
		await runSeedCommand(
			tx,
			scope,
			{
				requestId,
				kind: "trial_csv_prepared",
				payload: { trialId, version: 1 },
			},
			async () => {
				const rows = await projectSeedTrialCsv(tx, scope, trialId);
				csv = writeCsv(rows);
				const exportId = randomUUID();
				return {
					result: { exportId },
					apply: async () => {
						await tx.insert(s.seedEvents).values({
							organizationId: scope.organizationId,
							collectionId: scope.collectionId,
							actorId: scope.actorId,
							kind: "trial_csv_prepared",
							payload: {
								trialId,
								exportId,
								rowCount: rows.length,
								version: 1,
							},
						});
					},
				};
			},
		);
		if (csv === undefined)
			throw new SeedCommandConflict(
				"This file was already prepared. Start a new download to use the trial’s current data.",
			);
		return {
			data: Buffer.from(csv, "utf8").toString("base64"),
			filename: "seed-trial-facts.csv",
		};
	});
}
