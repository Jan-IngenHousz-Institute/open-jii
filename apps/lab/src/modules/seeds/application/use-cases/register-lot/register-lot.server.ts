import { eq } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { createSeedLotSchema } from "../../../core/models/registration.ts";
import type { CreateSeedLot } from "../../../core/models/registration.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import { registrationPayloadHash } from "../../../core/rules/registration-payload.ts";
import {
  allocateSeedRecordCode as code,
  newSeedLabelCode as labelCode,
} from "../../../infrastructure/repositories/seed-codes.repository.server.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import { priorCommand, registrationOwnerFields } from "../../services/registration.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedWrite } from "../../services/seed-store.server.ts";

export async function registerLot(
  db: Database,
  authorize: SeedAuthorization,
  input: CreateSeedLot,
) {
  const data = createSeedLotSchema.parse(input);
  return seedWrite(db, authorize, async (tx, scope) => {
    const payloadHash = registrationPayloadHash(data);
    const prior = await priorCommand(tx, scope, data.requestId, "lot_create", payloadHash);
    if (prior)
      return {
        id: String(prior.id),
        code: String(prior.code),
        packetId: String(prior.packetId),
        packetCode: String(prior.packetCode),
      };
    if (data.genotypeId) {
      const [genotype] = await tx
        .select({ id: s.seedGenotypes.id })
        .from(s.seedGenotypes)
        .where(seedWhere(scope, s.seedGenotypes, eq(s.seedGenotypes.id, data.genotypeId)));
      if (!genotype) throw new SeedError("Seed record was not found");
    }
    const { requestId: _, stockUnit, ...fields } = data;
    const [lot] = await tx
      .insert(s.seedLots)
      .values({
        ...registrationOwnerFields(scope),
        ...fields,
        code: await code(tx, scope, "lot"),
      })
      .returning();
    const packetCode = await code(tx, scope, "packet");
    let packet: typeof s.seedPackets.$inferSelect | undefined;
    // onConflictDoNothing keeps the transaction usable on a random-code collision.
    for (let attempt = 0; attempt < 8 && !packet; attempt++) {
      [packet] = await tx
        .insert(s.seedPackets)
        .values({
          ...registrationOwnerFields(scope),
          code: packetCode,
          labelCode: labelCode(),
          lotId: lot.id,
          stockUnit,
        })
        .onConflictDoNothing({ target: s.seedPackets.labelCode })
        .returning();
    }
    if (!packet) throw new SeedError("Could not allocate a seed label. Please retry.");
    const result = {
      id: lot.id,
      code: lot.code,
      packetId: packet.id,
      packetCode: packet.code,
    };
    await tx.insert(s.seedEvents).values({
      ...registrationOwnerFields(scope),
      kind: "lot_created",
      lotId: lot.id,
      packetId: packet.id,
      payload: { genotypeId: data.genotypeId, stockUnit },
    });
    await tx.insert(s.seedCommands).values({
      ...registrationOwnerFields(scope),
      requestId: data.requestId,
      kind: "lot_create",
      payloadHash,
      result,
    });
    return result;
  });
}
