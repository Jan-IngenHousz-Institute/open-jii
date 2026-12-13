import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Database } from "../../../../../db/client.server";
import * as s from "../../../../../db/schema";
import { SeedError } from "../../../core/models/seed-error";
import {
	type SeedLotThresholdInput,
	seedLotThresholdSchema,
} from "../../../core/models/status";
import { inputStockThreshold } from "../../../core/rules/status-threshold";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server";
import type { SeedAuthorization } from "../../services/seed-authorization.server";
import { runSeedCommand } from "../../services/seed-command.server";
import { seedWrite } from "../../services/seed-store.server";
import { readSeedStatuses } from "../../services/status.server";

export async function setLotThreshold(
	db: Database,
	authorize: SeedAuthorization,
	input: SeedLotThresholdInput,
) {
	const data = seedLotThresholdSchema.parse(input);
	return seedWrite(db, authorize, (tx, scope) =>
		runSeedCommand(
			tx,
			scope,
			{
				requestId: data.requestId,
				kind: "lot_threshold",
				payload: {
					lotId: data.lotId,
					threshold: data.threshold,
					reason: data.reason,
				},
			},
			async (command) => {
				const [lot] = await readSeedStatuses(tx, scope, data.lotId);
				if (!lot) throw new SeedError("Seed record was not found");
				if (!lot.thresholdEditable || !lot.unit)
					throw new SeedError(
						"A lot needs a single stock unit before editing its threshold",
					);
				const threshold = inputStockThreshold(data.threshold, lot.unit);
				const eventId = randomUUID();
				return {
					result: { lotId: data.lotId, eventId },
					apply: async () => {
						await tx
							.update(s.seedLots)
							.set({ lowStockThreshold: threshold })
							.where(
								seedWhere(scope, s.seedLots, eq(s.seedLots.id, data.lotId)),
							);
						await tx.insert(s.seedEvents).values({
							id: eventId,
							organizationId: scope.organizationId,
							collectionId: scope.collectionId,
							actorId: scope.actorId,
							lotId: data.lotId,
							kind: "lot_threshold_changed",
							reason: data.reason,
							payload: {
								commandId: command.commandId,
								before: lot.thresholdOverride,
								after: threshold,
							},
						});
					},
				};
			},
		),
	);
}
