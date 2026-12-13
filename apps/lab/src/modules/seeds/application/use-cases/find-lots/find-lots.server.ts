import type { Database } from "../../../../../db/client.server.ts";
import { seedFinderInput } from "../../../core/models/finder.ts";
import type { SeedFinderInput } from "../../../core/models/finder.ts";
import { readLotFinder } from "../../services/finder.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";

export function findLots(db: Database, authorize: SeedAuthorization, input: SeedFinderInput) {
  const filters = seedFinderInput.parse(input);
  return seedRead(authorize, (scope) =>
    db.transaction((tx) => readLotFinder(tx, scope, filters), {
      isolationLevel: "repeatable read",
      accessMode: "read only",
    }),
  );
}
