import type { Database } from "../../../../../db/client.server.ts";
import {
  canManageSeedCollection,
  type SeedAuthorization,
} from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";

export function getObservationSettings(db: Database, authorize: SeedAuthorization) {
  return seedRead(authorize, async (scope) => ({
    canEditTypes: await canManageSeedCollection(db, scope),
  }));
}
