import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Database } from "../../../../../db/client.server";
import * as s from "../../../../../db/schema";
import { SeedError } from "../../../core/models/seed-error";
import {
	type RecordSeedStockInput,
	recordSeedStockSchema,
} from "../../../core/models/stock-command";
import {
	formatSeedAmount,
	parseSeedAmount,
} from "../../../core/rules/seed-amount";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server";
import type { SeedAuthorization } from "../../services/seed-authorization.server";
import { runSeedCommand } from "../../services/seed-command.server";
import { applyStockMovements } from "../../services/seed-stock.server";
import { seedWrite } from "../../services/seed-store.server";

export function recordStockMovement(
	db: Database,
	authorize: SeedAuthorization,
	input: RecordSeedStockInput,
) {
	const data = recordSeedStockSchema.parse(input);
	return seedWrite(db, authorize, async (tx, scope) => {
		const [packet] = await tx
			.select()
			.from(s.seedPackets)
			.where(
				seedWhere(scope, s.seedPackets, eq(s.seedPackets.id, data.packetId)),
			);
		if (!packet) throw new SeedError("Seed record was not found");
		const unit = packet.stockUnit;
		if (unit !== "grams" && unit !== "seeds")
			throw new SeedError("Invalid seed stock unit");
		const negative =
			data.kind === "correction" &&
			data.correction === "delta" &&
			data.amount.startsWith("-");
		const amount =
			(negative ? "-" : "") +
			formatSeedAmount(
				parseSeedAmount(negative ? data.amount.slice(1) : data.amount, unit),
				unit,
			);
		const payload = { ...data, amount };
		return runSeedCommand(
			tx,
			scope,
			{ requestId: data.requestId, kind: "stock_v1", payload },
			async (command) => {
				const movementId = randomUUID();
				return {
					result: { packetId: packet.id, movementId },
					apply: async () => {
						await applyStockMovements(tx, scope, command, [
							{
								...payload,
								id: movementId,
								unit,
							},
						]);
					},
				};
			},
		);
	});
}
