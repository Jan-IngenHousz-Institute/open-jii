import { z } from "zod";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { createSeedGenotypeSchema } from "../../../core/models/registration.ts";
import type { CreateSeedGenotype } from "../../../core/models/registration.ts";
import { registrationPayloadHash } from "../../../core/rules/registration-payload.ts";
import { createSeedGenotypeRecord } from "../../services/genotype-record.server.ts";
import { priorCommand, registrationOwnerFields } from "../../services/registration.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedWrite } from "../../services/seed-store.server.ts";

export async function registerGenotype(
  db: Database,
  authorize: SeedAuthorization,
  input: CreateSeedGenotype,
) {
  const data = createSeedGenotypeSchema.parse(input);
  return seedWrite(db, authorize, async (tx, scope) => {
    const payloadHash = registrationPayloadHash(data);
    const prior = await priorCommand(tx, scope, data.requestId, "genotype_create", payloadHash);
    if (prior) return z.object({ id: z.string(), code: z.string() }).parse(prior);
    const { requestId: _, ...fields } = data;
    const record = await createSeedGenotypeRecord(tx, scope, fields);
    const result = { id: record.id, code: record.code };
    await tx.insert(s.seedEvents).values({
      ...registrationOwnerFields(scope),
      kind: "genotype_created",
      payload: { genotypeId: record.id },
    });
    await tx.insert(s.seedCommands).values({
      ...registrationOwnerFields(scope),
      requestId: data.requestId,
      kind: "genotype_create",
      payloadHash,
      result,
    });
    return result;
  });
}
