import { randomUUID } from "node:crypto";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import { parseSowingListInput } from "../../../core/rules/sowing-list-input.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { runSeedCommand } from "../../services/seed-command.server.ts";
import { seedWrite } from "../../services/seed-store.server.ts";
import { applySeedSowings } from "../../services/sowing-effects.server.ts";
import type { SeedSowingEffect } from "../../services/sowing-effects.server.ts";
import { sowingListContent } from "../../services/sowing-list-content.server.ts";
import {
  findSowingListReceiptRecord,
  resolveSowingList,
} from "../../services/sowing-list.server.ts";

export function confirmSowingList(db: Database, authorize: SeedAuthorization, raw: unknown) {
  return seedWrite(db, authorize, async (tx, scope) => {
    const input = parseSowingListInput(raw);
    const parsed = sowingListContent(input);
    const previous = await findSowingListReceiptRecord(tx, scope, parsed.requestId);
    if (previous && previous.actorId !== scope.actorId)
      throw new SeedError("This list was already imported. No seed was withdrawn again.");
    return runSeedCommand(
      tx,
      scope,
      {
        requestId: parsed.requestId,
        kind: "sowing_list_confirmed",
        payload: {
          trialId: input.trialId,
          sownOn: input.sownOn,
          digest: parsed.digest,
        },
      },
      async (command) => {
        const planned = await resolveSowingList(tx, scope, input, parsed.rows);
        if (planned.some((r) => r.row.errors.length))
          throw new SeedError(
            "The list is no longer ready. Preview again and fix every row; nothing was imported.",
          );
        const plots: (typeof s.seedPlots.$inferInsert)[] = [];
        const facts: SeedSowingEffect[] = planned.map((p) => {
          if (!p.packet || !p.stockUnit)
            throw new SeedError("Preview again; a packet is unavailable.");
          const plotId = p.plot?.id ?? randomUUID();
          if (!p.plot)
            plots.push({
              id: plotId,
              organizationId: scope.organizationId,
              collectionId: scope.collectionId,
              actorId: scope.actorId,
              trialId: input.trialId,
              identifier: p.row.identifier,
              replicate: p.row.replicate,
            });
          return {
            draft: { plotId, amount: p.row.amount, sownOn: input.sownOn },
            selected: { id: p.packet.id, lotId: p.packet.lotId },
            stockUnit: p.stockUnit,
            sowingId: randomUUID(),
            movementId: randomUUID(),
          };
        });
        return {
          result: {
            sowingIds: facts.map((f) => f.sowingId),
            movementIds: facts.map((f) => f.movementId),
          },
          apply: async () => {
            if (plots.length) await tx.insert(s.seedPlots).values(plots);
            await applySeedSowings(tx, scope, command, input.trialId, facts);
          },
        };
      },
    );
  });
}
