import type { Database } from "../../../../../db/client.server.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";
import { readSeedStatuses } from "../../services/status.server.ts";

export function getLotStatus(db: Database, authorize: SeedAuthorization, lotId: string) {
  return seedRead(authorize, async (scope) => {
    const [row] = await readSeedStatuses(db, scope, lotId);
    if (!row) throw new SeedError("Seed record was not found");
    return row;
  });
}
