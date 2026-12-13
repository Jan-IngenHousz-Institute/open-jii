import type { Database } from "../../../../../db/client.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";
import { readSeedSowingObservations } from "../../services/sowing-observations.server.ts";

export function getSowingObservations(
  db: Database,
  authorize: SeedAuthorization,
  sowingId: string,
) {
  return seedRead(
    authorize,
    async (scope) => (await readSeedSowingObservations(db, scope, [sowingId]))[0],
  );
}
