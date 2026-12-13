import { randomBytes, randomUUID } from "node:crypto";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { commitSeedImportSchema, SEED_IMPORT_FORMAT } from "../../../core/models/import.ts";
import type { CommitSeedImport } from "../../../core/models/import.ts";
import type { SeedScope } from "../../../core/models/seed-access.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import { importLotFields } from "../../../core/rules/import-fields.ts";
import { importHash } from "../../../infrastructure/adapters/import-parser.server.ts";
import { resolveImportRecords } from "../../services/import.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { runSeedCommand } from "../../services/seed-command.server.ts";
import { applyStockMovements } from "../../services/seed-stock.server.ts";
import type { SeedStockMovementInput } from "../../services/seed-stock.server.ts";
import { seedWrite } from "../../services/seed-store.server.ts";

// oxlint-disable-next-line typescript/consistent-type-definitions -- JSON payloads require the implicit index signature of a type alias.
type ImportResult = {
  importId: string;
  alreadyImported: boolean;
  rows: s.JsonObject[];
  newLots: number;
  newGenotypes: number;
  openingMovements: number;
  matchedLots: number;
};

function importOwnerReference(scope: SeedScope) {
  return {
    organizationId: scope.organizationId,
    collectionId: scope.collectionId,
    actorId: scope.actorId,
  };
}

export async function commitImport(
  db: Database,
  authorize: SeedAuthorization,
  input: CommitSeedImport,
) {
  const data = commitSeedImportSchema.parse(input);
  const digest = importHash(data.text);
  return seedWrite(db, authorize, (tx, scope) =>
    runSeedCommand<ImportResult>(
      tx,
      scope,
      {
        requestId: data.requestId,
        kind: "import_v1",
        payload: {
          digest,
          formatVersion: SEED_IMPORT_FORMAT,
          previewHash: data.previewHash,
        },
      },
      async (command) => {
        const { preview, parsed, prior, genotypes, genotypeNames } = await resolveImportRecords(
          tx,
          scope,
          data.text,
        );
        if (prior)
          return {
            result: {
              importId: prior.id,
              alreadyImported: true,
              rows: prior.rowIds,
              newLots: 0,
              newGenotypes: 0,
              openingMovements: 0,
              matchedLots: prior.rowCount,
            },
            apply: async () => {},
          };
        if (preview.previewHash !== data.previewHash)
          throw new SeedError("The preview changed. Preview this file again before importing.");
        if (preview.errors.length || preview.rows.some((r) => r.state === "error"))
          throw new SeedError(
            "Import has row errors. Fix them and preview again; nothing was saved.",
          );
        const newGenotypes: (typeof s.seedGenotypes.$inferInsert)[] = [];
        const genotypeIds = new Map(genotypes.map((g) => [g.code, g.id]));
        const prepared = parsed.rows.map((row, i) => {
          if (!row.fields) throw new SeedError("Import has row errors");
          const fields = row.fields;
          if (fields.genotypeCode && !genotypeIds.has(fields.genotypeCode)) {
            const id = randomUUID();
            genotypeIds.set(fields.genotypeCode, id);
            const name = genotypeNames.get(fields.genotypeCode)?.[0];
            if (!name) throw new SeedError("A genotype name is missing");
            newGenotypes.push({
              ...importOwnerReference(scope),
              id,
              code: fields.genotypeCode,
              name,
            });
          }
          const target = preview.rows[i];
          return {
            fields,
            target,
            lotId: target.lotId ?? randomUUID(),
            packetId: target.packetId ?? randomUUID(),
            genotypeId:
              target.state === "matching"
                ? target.genotypeId
                : fields.genotypeCode
                  ? (genotypeIds.get(fields.genotypeCode) ?? null)
                  : null,
            movementId: target.state === "new" && fields.amount !== null ? randomUUID() : null,
          };
        });
        const importId = randomUUID(),
          newRows = prepared.filter((p) => p.target.state === "new");
        const rowIds = prepared.map((p) => ({
          row: p.target.row,
          lotId: p.lotId,
          packetId: p.packetId,
          genotypeId: p.genotypeId,
          movementId: p.movementId,
        }));
        const result = {
          importId,
          alreadyImported: false,
          rows: rowIds,
          newLots: newRows.length,
          newGenotypes: newGenotypes.length,
          openingMovements: prepared.filter((p) => p.movementId !== null).length,
          matchedLots: prepared.length - newRows.length,
        };
        return {
          result,
          apply: async () => {
            if (newGenotypes.length) await tx.insert(s.seedGenotypes).values(newGenotypes);
            if (newRows.length) {
              await tx.insert(s.seedLots).values(
                newRows.map((p) => ({
                  ...importOwnerReference(scope),
                  id: p.lotId,
                  code: p.fields.lotCode,
                  genotypeId: p.genotypeId,
                  ...Object.fromEntries(importLotFields.map((key) => [key, p.fields[key]])),
                })),
              );
              let pending = newRows;
              for (let attempt = 0; attempt < 8 && pending.length; attempt++) {
                const inserted = await tx
                  .insert(s.seedPackets)
                  .values(
                    pending.map((p) => ({
                      ...importOwnerReference(scope),
                      id: p.packetId,
                      code: p.fields.packetCode,
                      lotId: p.lotId,
                      stockUnit: p.fields.unit,
                      placeId: p.target.placeId,
                      labelCode: `S${[...randomBytes(8)].map((v) => "0123456789ABCDEFGHJKMNPQRSTVWXYZ"[v & 31]).join("")}`,
                    })),
                  )
                  .onConflictDoNothing({ target: s.seedPackets.labelCode })
                  .returning({ id: s.seedPackets.id });
                const done = new Set(inserted.map((r) => r.id));
                pending = pending.filter((p) => !done.has(p.packetId));
              }
              if (pending.length)
                throw new SeedError("Could not allocate seed labels. Retry the import.");
            }
            const movements: SeedStockMovementInput[] = prepared.flatMap((p) =>
              p.movementId && p.fields.amount !== null
                ? [
                    {
                      id: p.movementId,
                      packetId: p.packetId,
                      unit: p.fields.unit,
                      kind: "receipt",
                      amount: p.fields.amount,
                      reason: "Opening stock from seed import",
                    },
                  ]
                : [],
            );
            await applyStockMovements(tx, scope, command, movements);
            const events = [
              ...newGenotypes.map((g) => ({
                ...importOwnerReference(scope),
                kind: "genotype_created",
                payload: { genotypeId: g.id ?? null },
              })),
              ...newRows.map((p) => ({
                ...importOwnerReference(scope),
                kind: "lot_created",
                lotId: p.lotId,
                packetId: p.packetId,
                payload: {
                  importId,
                  genotypeId: p.genotypeId,
                  stockUnit: p.fields.unit,
                },
              })),
              ...newRows.flatMap((p) =>
                p.target.placeId === null
                  ? []
                  : [
                      {
                        ...importOwnerReference(scope),
                        kind: "packet_moved",
                        lotId: p.lotId,
                        packetId: p.packetId,
                        reason: "Initial placement from seed import",
                        payload: {
                          fromPlaceId: null,
                          toPlaceId: p.target.placeId,
                          commandId: command.commandId,
                        },
                      },
                    ],
              ),
              {
                ...importOwnerReference(scope),
                kind: "seed_imported",
                payload: {
                  importId,
                  newLots: result.newLots,
                  matchedLots: result.matchedLots,
                  openingMovements: result.openingMovements,
                },
              },
            ];
            await tx.insert(s.seedEvents).values(events);
            await tx.insert(s.seedImports).values({
              ...importOwnerReference(scope),
              id: importId,
              commandId: command.commandId,
              digest,
              formatVersion: SEED_IMPORT_FORMAT,
              rowCount: rowIds.length,
              rowIds,
            });
          },
        };
      },
    ),
  );
}
