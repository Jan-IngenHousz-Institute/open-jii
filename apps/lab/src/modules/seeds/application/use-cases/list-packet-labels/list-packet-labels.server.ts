import { asc, eq, inArray } from "drizzle-orm";

import { hostedLabelOrigin } from "../../../../../common/http/label-origin.ts";
import type { Transaction } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { SEED_LABEL_LIMIT, seedLabelSource } from "../../../core/models/label.ts";
import type { SeedLabel, SeedLabelSource } from "../../../core/models/label.ts";
import type { SeedScope } from "../../../core/models/seed-access.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import { seedLabelUrl } from "../../../core/rules/label.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";

async function readLabels(tx: Transaction, scope: SeedScope, source: SeedLabelSource) {
  if (source.kind !== "packets") {
    const table = source.kind === "lot" ? s.seedLots : s.seedGenotypes;
    const [root] = await tx
      .select({ id: table.id })
      .from(table)
      .where(seedWhere(scope, table, eq(table.id, source.id)))
      .limit(1);
    if (!root) throw new SeedError("Seed record was not found");
  }
  const selected = source.kind === "packets" ? [...new Set(source.packetIds)] : undefined;
  const rows = await tx
    .select({
      packetId: s.seedPackets.id,
      packetCode: s.seedPackets.code,
      labelCode: s.seedPackets.labelCode,
      lot: { id: s.seedLots.id, code: s.seedLots.code },
      genotype: { code: s.seedGenotypes.code, name: s.seedGenotypes.name },
      originPlot: s.seedLots.originPlot,
    })
    .from(s.seedPackets)
    .innerJoin(s.seedLots, seedWhere(scope, s.seedLots, eq(s.seedLots.id, s.seedPackets.lotId)))
    .leftJoin(
      s.seedGenotypes,
      seedWhere(scope, s.seedGenotypes, eq(s.seedGenotypes.id, s.seedLots.genotypeId)),
    )
    .where(
      seedWhere(
        scope,
        s.seedPackets,
        source.kind === "lot"
          ? eq(s.seedLots.id, source.id)
          : source.kind === "genotype"
            ? eq(s.seedLots.genotypeId, source.id)
            : inArray(s.seedPackets.id, source.packetIds),
      ),
    )
    .orderBy(asc(s.seedPackets.code))
    .limit(SEED_LABEL_LIMIT + 1);
  if (rows.length > SEED_LABEL_LIMIT)
    throw new SeedError(`Select at most ${SEED_LABEL_LIMIT} packets for one print queue.`);
  if (selected && rows.length !== selected.length) throw new SeedError("Seed record was not found");
  const origin = hostedLabelOrigin(process.env);
  const labels: SeedLabel[] = rows.map((row) => ({
    ...row,
    scanText: seedLabelUrl(row.labelCode, origin),
  }));
  if (!selected) return labels;
  const byId = new Map(labels.map((label) => [label.packetId, label]));
  return selected.map((id) => {
    const label = byId.get(id);
    if (!label) throw new SeedError("Seed record was not found");
    return label;
  });
}

export function listPacketLabels(
  db: Database,
  authorize: SeedAuthorization,
  input: SeedLabelSource,
) {
  const source = seedLabelSource.parse(input);
  return seedRead(authorize, (scope) =>
    db.transaction((tx) => readLabels(tx, scope, source), {
      isolationLevel: "repeatable read",
      accessMode: "read only",
    }),
  );
}
