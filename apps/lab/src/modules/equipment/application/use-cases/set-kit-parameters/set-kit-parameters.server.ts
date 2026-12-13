import { eq } from "drizzle-orm";

import type { Actor, Transaction } from "../../../../../common/transaction.server.ts";
import * as s from "../../../../../db/schema.ts";
import type { KitAdministrationData } from "../../../core/models/kit-administration.ts";
import { kitParametersSchema } from "../../../core/models/kit-rule.ts";
import type { readKitAdministrationSnapshot } from "../../../infrastructure/repositories/kit-administration.repository.server.ts";
import { writeEvent } from "../../services/register-events.server.ts";
export async function setKitParameters(
  tx: Transaction,
  actor: Actor,
  data: Extract<KitAdministrationData, { action: "parameters" }>,
  before: Awaited<ReturnType<typeof readKitAdministrationSnapshot>>,
) {
  const parameters = kitParametersSchema.parse(data.values);
  for (const [key, value] of Object.entries(parameters)) {
    const name = key as keyof typeof parameters;
    const previous = before.parameters.find((row) => row.key === name);
    if (!previous) throw new Error("Kit parameters are missing. Run reference bootstrap first.");
    if (previous.value === value) continue;
    const [saved] = await tx
      .update(s.kitParameters)
      .set({ value, updatedAt: new Date(), updatedBy: actor.id })
      .where(eq(s.kitParameters.key, name))
      .returning();
    await writeEvent(tx, actor.id, "kit_parameter_changed", null, {
      key,
      before: { ...previous },
      after: { ...saved, updatedAt: saved.updatedAt.toISOString() },
      reason: data.changeReason,
    });
  }
}
