import type { Database } from "../../../../../db/client.server.ts";
import { metadataTrialInput } from "../../../core/models/metadata.ts";
import { metadataInput } from "../../../core/rules/metadata-input.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedWrite } from "../../services/seed-store.server.ts";
import { readSeedTrialSnapshot } from "../../services/trial-snapshot.server.ts";

export function previewMetadataSheet(db: Database, authorize: SeedAuthorization, raw: unknown) {
  return seedWrite(db, authorize, async (tx, scope) => {
    const { trialId } = metadataInput(metadataTrialInput, raw);
    const { metadata: data } = await readSeedTrialSnapshot(tx, scope, trialId);
    return {
      rows: data.rows.map((row) => ({
        plot_id: row.plot_id,
        lot_code: row.lot_code,
        sowing_state: row.sowing_state,
      })),
      excluded: data.excluded,
    };
  });
}
