import { eq } from "drizzle-orm";
import type * as CryptoModule from "node:crypto";
import { createHash, randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import {
  JII_SEED_ORGANIZATION,
  seedAuthorization,
} from "../../services/seed-authorization.server.ts";
import { createTrial } from "../create-trial/create-trial.server.ts";
import { saveSowingDraft } from "../save-sowing-draft/save-sowing-draft.server.ts";
import { confirmSowings } from "./confirm-sowings.server.ts";

const state = vi.hoisted(() => ({
  ids: [] as `${string}-${string}-${string}-${string}-${string}`[],
}));
vi.mock("node:crypto", async (original) => {
  const crypto = await original<typeof CryptoModule>();
  return {
    ...crypto,
    randomUUID: () => state.ids.shift() ?? crypto.randomUUID(),
  };
});
it("retains the pre-extraction confirmation result bytes, payload hash and immutable replay receipt", async () => {
  const store = await testDatabase(4, true);
  try {
    const actorId = "compat-pilot";
    await store.db.insert(s.user).values({
      id: actorId,
      name: "Compatibility",
      email: "compat@example.test",
      accessStatus: "approved",
    });
    const collection = (await store.db.select().from(s.seedCollections))[0];
    const owner = {
      organizationId: JII_SEED_ORGANIZATION,
      collectionId: collection.id,
      actorId,
    };
    const [lot] = await store.db
      .insert(s.seedLots)
      .values({ ...owner, code: "L-compat" })
      .returning();
    const [packet] = await store.db
      .insert(s.seedPackets)
      .values({
        ...owner,
        lotId: lot.id,
        code: "P-compat",
        labelCode: "S12345678",
        stockUnit: "seeds",
        balance: "10",
      })
      .returning();
    const apiAuthorization = seedAuthorization(
      store.db,
      async () => ({ id: actorId, accessStatus: "approved" }),
      () => ({
        SEEDS_PILOT: JSON.stringify({
          organizationId: JII_SEED_ORGANIZATION,
          userIds: [actorId],
        }),
      }),
    );
    const { trialId } = await createTrial(store.db, apiAuthorization, {
      requestId: randomUUID(),
      name: "Compatibility",
      season: "2026",
      site: "Lab",
      experimentReference: null,
    });
    const draft = await saveSowingDraft(store.db, apiAuthorization, {
      requestId: randomUUID(),
      trialId,
      draftId: null,
      version: null,
      identifier: "001",
      replicate: "01",
      packetId: packet.id,
      unit: "seeds",
      amount: "2",
      sownOn: "2026-11-13",
    });
    const commandId = "00000000-0000-4000-8000-000000000010";
    const sowingId = "00000000-0000-4000-8000-000000000011";
    const movementId = "00000000-0000-4000-8000-000000000012";
    const requestId = randomUUID();
    const drafts = [{ draftId: draft.draftId, version: draft.version }];
    state.ids = [commandId, sowingId, movementId];
    const result = await confirmSowings(store.db, apiAuthorization, {
      requestId,
      trialId,
      drafts,
    });
    const bytes =
      '{"movementIds":["00000000-0000-4000-8000-000000000012"],"sowingIds":["00000000-0000-4000-8000-000000000011"]}';
    expect(Buffer.from(JSON.stringify(result))).toEqual(Buffer.from(bytes));
    const [receipt] = await store.db
      .select()
      .from(s.seedCommands)
      .where(eq(s.seedCommands.requestId, requestId));
    const canonical = `{"drafts":[{"draftId":${JSON.stringify(draft.draftId)},"version":${JSON.stringify(draft.version)}}],"trialId":${JSON.stringify(trialId)}}`;
    expect(receipt).toMatchObject({
      id: commandId,
      kind: "sowings_confirmed",
      payloadHash: createHash("sha256").update(canonical).digest("hex"),
      result: JSON.parse(bytes),
    });
    const before =
      await store.inspect`select row_to_json(c) receipt from seed_commands c where request_id=${requestId}`;
    expect(
      Buffer.from(
        JSON.stringify(
          await confirmSowings(store.db, apiAuthorization, {
            requestId,
            trialId,
            drafts,
          }),
        ),
      ),
    ).toEqual(
      Buffer.from(
        '{"sowingIds":["00000000-0000-4000-8000-000000000011"],"movementIds":["00000000-0000-4000-8000-000000000012"]}',
      ),
    );
    expect(
      await store.inspect`select row_to_json(c) receipt from seed_commands c where request_id=${requestId}`,
    ).toEqual(before);
    const [sowing] = await store.db
      .select()
      .from(s.seedSowings)
      .where(eq(s.seedSowings.id, sowingId));
    expect(sowing).toMatchObject({
      commandId,
      amount: "2.000",
      stockUnit: "seeds",
      sownOn: "2026-11-13",
    });
    const [movement] = await store.db
      .select()
      .from(s.seedStockMovements)
      .where(eq(s.seedStockMovements.id, movementId));
    expect(movement).toMatchObject({
      commandId,
      reason: "Sowing confirmation",
      before: "10.000",
      after: "8.000",
    });
  } finally {
    state.ids = [];
    await store.dispose();
  }
});
