import { randomUUID } from "node:crypto";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { prepareSeedMetadataInput } from "../../../core/models/metadata.ts";
import { orderedMetadataFields } from "../../../core/rules/metadata-fields.ts";
import { metadataInput } from "../../../core/rules/metadata-input.ts";
import { seedMetadataWorkbook } from "../../../infrastructure/adapters/metadata-workbook.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { runSeedCommand, SeedCommandConflict } from "../../services/seed-command.server.ts";
import { seedWrite } from "../../services/seed-store.server.ts";
import { readSeedTrialSnapshot } from "../../services/trial-snapshot.server.ts";

export function prepareMetadataSheet(
  db: Database,
  authorize: SeedAuthorization,
  raw: unknown,
  writeWorkbook = seedMetadataWorkbook,
) {
  return seedWrite(db, authorize, async (tx, scope) => {
    const { requestId, trialId, fields: selection } = metadataInput(prepareSeedMetadataInput, raw);
    const fields = orderedMetadataFields(selection);
    let workbook: Buffer | undefined;
    await runSeedCommand(
      tx,
      scope,
      {
        requestId,
        kind: "metadata_prepared",
        payload: { trialId, fields },
      },
      async (command) => {
        const { metadata: data } = await readSeedTrialSnapshot(tx, scope, trialId);
        workbook = await writeWorkbook(data.rows, fields);
        const exportId = randomUUID();
        const owner = {
          organizationId: scope.organizationId,
          collectionId: scope.collectionId,
          actorId: scope.actorId,
        };
        return {
          result: { exportId },
          apply: async () => {
            await tx.insert(s.seedMetadataExports).values({
              ...owner,
              id: exportId,
              trialId,
              commandId: command.commandId,
              fieldKeys: fields,
            });
            await tx.insert(s.seedEvents).values({
              ...owner,
              kind: "metadata_prepared",
              payload: { trialId, exportId },
            });
          },
        };
      },
    );
    // A receipt stores no row contents. Replaying it must not generate a
    // different file from changed trial/genotype facts under the same id.
    if (!workbook)
      throw new SeedCommandConflict(
        "This file was already prepared. Start a new download to use the trial’s current data.",
      );
    return {
      data: workbook.toString("base64"),
      filename: "seed-trial-metadata.xlsx",
    };
  });
}
