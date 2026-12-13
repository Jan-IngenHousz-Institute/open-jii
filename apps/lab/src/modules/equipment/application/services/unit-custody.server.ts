import type { Transaction } from "../../../../common/transaction.server";
import type { Asset } from "../../core/models/unit";
import { custodyStatusAt } from "../../core/rules/unit-status";
import {
	findActiveCustody,
	findLocation,
} from "../../infrastructure/repositories/units.repository.server";
export async function statusFromCustody(tx: Transaction, asset: Asset) {
	const allocation = await findActiveCustody(tx, asset);
	return allocation
		? custodyStatusAt((await findLocation(tx, allocation.locationId)).kind)
		: ("available" as const);
}
