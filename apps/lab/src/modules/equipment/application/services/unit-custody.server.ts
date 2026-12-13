import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Asset } from "../../core/models/unit.ts";
import { custodyStatusAt } from "../../core/rules/unit-status.ts";
import {
  findActiveCustody,
  findLocation,
} from "../../infrastructure/repositories/units.repository.server.ts";
export async function statusFromCustody(tx: Transaction, asset: Asset) {
  const allocation = await findActiveCustody(tx, asset);
  return allocation
    ? custodyStatusAt((await findLocation(tx, allocation.locationId)).kind)
    : ("available" as const);
}
