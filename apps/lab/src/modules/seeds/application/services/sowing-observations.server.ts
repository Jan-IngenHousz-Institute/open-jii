import { inArray } from "drizzle-orm";
import { z } from "zod";
import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import type { SeedScope } from "../../core/models/seed-access.ts";
import { SeedError } from "../../core/models/seed-error.ts";
import {
	readObservationRows,
	readObservationSowingTargets,
} from "./observation-read.server.ts";

/** Export callers must mint scope through Seed authorization; ids never establish access. */
export async function readSeedSowingObservations(
	db: Database,
	scope: SeedScope,
	sowingIds: readonly string[],
) {
	return db.transaction(
		(tx) => readSeedSowingObservationsInTransaction(tx, scope, sowingIds),
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
}

/** The caller owns snapshot/locking. Never starts a transaction or authorizes ids. */
export async function readSeedSowingObservationsInTransaction(
	tx: Transaction,
	scope: SeedScope,
	sowingIds: readonly string[],
) {
	const ids = z.array(z.uuid()).max(200).parse(sowingIds);
	if (new Set(ids).size !== ids.length)
		throw new SeedError("Select each sowing once");
	const targets = ids.length
		? await readObservationSowingTargets(tx, scope, ids)
		: [];
	if (targets.length !== ids.length)
		throw new SeedError("Seed record was not found");
	const rows = ids.length
		? await readObservationRows(
				tx,
				scope,
				inArray(s.seedObservations.sowingId, ids),
			)
		: [];
	return targets.map((target) => ({
		target,
		observations: rows.filter((row) => row.sowingId === target.sowingId),
	}));
}
