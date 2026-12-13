import { eq, inArray, or } from "drizzle-orm";

import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import type { SeedImportPreview, SeedImportPreviewRow } from "../../core/models/import.ts";
import type { SeedScope } from "../../core/models/seed-access.ts";
import { importLotFields } from "../../core/rules/import-fields.ts";
import { importHash, parseSeedImport } from "../../infrastructure/adapters/import-parser.server.ts";
import { seedWhere } from "../../infrastructure/repositories/seed-scope.server.ts";

type ReadStore = Pick<Database, "select">;

const unique = (values: string[]) => [...new Set(values)];

export async function resolveImportRecords(db: ReadStore, scope: SeedScope, text: string) {
  const parsed = parseSeedImport(text);
  const [prior] = await db
    .select()
    .from(s.seedImports)
    .where(seedWhere(scope, s.seedImports, eq(s.seedImports.digest, parsed.digest)));
  const fields = parsed.rows.flatMap((r) => (r.fields ? [r.fields] : []));
  const genotypes = prior
    ? []
    : await db
        .select()
        .from(s.seedGenotypes)
        .where(
          seedWhere(
            scope,
            s.seedGenotypes,
            inArray(
              s.seedGenotypes.code,
              unique(fields.flatMap((r) => (r.genotypeCode ? [r.genotypeCode] : []))),
            ),
          ),
        );
  const lots = prior
    ? []
    : await db
        .select()
        .from(s.seedLots)
        .where(
          seedWhere(
            scope,
            s.seedLots,
            inArray(s.seedLots.code, unique(fields.map((r) => r.lotCode))),
          ),
        );
  const packets = prior
    ? []
    : await db
        .select()
        .from(s.seedPackets)
        .where(
          seedWhere(
            scope,
            s.seedPackets,
            or(
              inArray(
                s.seedPackets.lotId,
                lots.map((r) => r.id),
              ),
              inArray(s.seedPackets.code, unique(fields.map((r) => r.packetCode))),
            ),
          ),
        );
  const places = prior
    ? []
    : await db.select().from(s.seedPlaces).where(seedWhere(scope, s.seedPlaces)).limit(2001);
  const errors = [...parsed.errors];
  if (places.length > 2000) errors.push("Storage exceeds this import's 2000-place lookup limit");
  const genotypeNames = new Map<string, string[]>();
  for (const row of fields)
    if (row.genotypeCode && row.genotypeName)
      genotypeNames.set(
        row.genotypeCode,
        unique([...(genotypeNames.get(row.genotypeCode) ?? []), row.genotypeName]),
      );
  const rows: SeedImportPreviewRow[] = parsed.rows.map((row) => {
    const problems = [...row.errors];
    const result: SeedImportPreviewRow = {
      row: row.row,
      cells: row.cells,
      errors: problems,
      state: "error",
      genotypeId: null,
      lotId: null,
      packetId: null,
      placeId: null,
    };
    if (!row.fields) return result;
    if (prior) {
      result.state = "matching";
      return result;
    }
    const data = row.fields;
    if (parsed.rows.filter((r) => r.cells.lot_code === data.lotCode).length > 1)
      problems.push("Duplicate lot_code in this file");
    if (parsed.rows.filter((r) => r.cells.packet_code === data.packetCode).length > 1)
      problems.push("Duplicate packet_code in this file");
    const genotype = genotypes.find((g) => g.code === data.genotypeCode);
    result.genotypeId = genotype?.id ?? null;
    const names = data.genotypeCode ? (genotypeNames.get(data.genotypeCode) ?? []) : [];
    if (names.length > 1) problems.push("Conflicting names for the same genotype_code");
    if (data.genotypeCode && !genotype && !names.length)
      problems.push("genotype_name is required for a new genotype_code");
    if (genotype && names.some((name) => name !== genotype.name))
      problems.push("genotype_name conflicts with the existing record");
    let parent: string | null = null;
    for (const [name, kind] of [
      [data.room, "room"],
      [data.cabinet, "cabinet"],
      [data.box, "box"],
    ] as const) {
      if (name === null) break;
      const matches = places.filter(
        (place) => place.kind === kind && place.name === name && place.parentId === parent,
      );
      if (matches.length !== 1) {
        problems.push(`Storage ${kind} is missing or ambiguous under its exact parent`);
        break;
      }
      parent = matches[0].id;
    }
    result.placeId = parent;
    const lot = lots.find((l) => l.code === data.lotCode);
    if (lot) {
      result.lotId = lot.id;
      if (!data.genotypeCode) result.genotypeId = lot.genotypeId;
      const owned = packets.filter((p) => p.lotId === lot.id);
      const packet = owned.length === 1 && owned[0].code === data.packetCode ? owned[0] : null;
      result.packetId = packet?.id ?? null;
      if (!packet) problems.push("Existing lot must have exactly one packet with this packet_code");
      if (packet && packet.stockUnit !== data.unit)
        problems.push("unit conflicts with the existing packet");
      if (packet && parent !== null && packet.placeId !== parent)
        problems.push("Storage conflicts with the existing packet");
      if (data.genotypeCode && (!genotype || lot.genotypeId !== genotype.id))
        problems.push("genotype_code conflicts with the existing lot");
      for (const key of importLotFields)
        if (data[key] !== null && data[key] !== lot[key])
          problems.push(`${key} conflicts with the existing lot`);
      if (data.amount !== null)
        problems.push(
          "Opening amount is allowed only for new lots; leave it blank to match an existing lot",
        );
    } else if (packets.some((p) => p.code === data.packetCode))
      problems.push("packet_code belongs to an existing lot");
    result.state = problems.length ? "error" : lot ? "matching" : "new";
    return result;
  });
  const preview: SeedImportPreview = {
    digest: parsed.digest,
    errors,
    rows,
    alreadyImported: !!prior,
    importId: prior?.id ?? null,
    previewHash: "",
  };
  preview.previewHash = importHash(JSON.stringify({ ...preview, previewHash: undefined }));
  return { preview, parsed, prior, genotypes, genotypeNames };
}
