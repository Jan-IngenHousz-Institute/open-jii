import type { Database } from "../../../../../db/client.server.ts";
import { seedStockFilterSchema } from "../../../core/models/status.ts";
import type { SeedStockFilter } from "../../../core/models/status.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";
import { readSeedStatuses } from "../../services/status.server.ts";

export function listLotStatuses(
  db: Database,
  authorize: SeedAuthorization,
  filter: SeedStockFilter = "all",
) {
  return seedRead(authorize, async (scope) => {
    const selected = seedStockFilterSchema.parse(filter);
    const rows = await readSeedStatuses(db, scope);
    return selected === "all" ? rows : rows.filter((row) => row.attention === selected);
  });
}
