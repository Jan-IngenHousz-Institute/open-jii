import type { Database } from "../../../../../db/client.server.ts";
import { previewSeedImportSchema } from "../../../core/models/import.ts";
import { resolveImportRecords } from "../../services/import.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";

export async function previewImport(
  db: Database,
  authorize: SeedAuthorization,
  input: { text: string },
) {
  const data = previewSeedImportSchema.parse(input);
  return seedRead(authorize, (scope) =>
    db.transaction(async (tx) => (await resolveImportRecords(tx, scope, data.text)).preview, {
      isolationLevel: "repeatable read",
      accessMode: "read only",
    }),
  );
}
