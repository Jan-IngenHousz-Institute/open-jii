import { eq, sql } from "drizzle-orm";

import type { Actor, Transaction } from "../../../../common/transaction.server.ts";
import * as s from "../../../../db/schema.ts";
import type { RegisterInput } from "../../core/models/workflow.ts";
import { validateTypeFields } from "../../core/rules/type-fields.ts";
import { canonicalSerial } from "../../core/rules/unit-identity.ts";
import { assertUsable } from "../../core/rules/unit-status.ts";
import {
  findUnitByTag,
  findUnitType,
} from "../../infrastructure/repositories/units.repository.server.ts";
import { changeKitMembership } from "./kit-membership.server.ts";
import { writeEvent } from "./register-events.server.ts";
export async function registerUnit(
  tx: Transaction,
  actor: Actor,
  input: RegisterInput,
  warnings: string[] = [],
) {
  const [type] = await tx
    .update(s.assetTypes)
    .set({ nextTag: sql`${s.assetTypes.nextTag} + 1` })
    .where(eq(s.assetTypes.key, input.typeKey))
    .returning();
  if (!type) throw new Error(`Unknown type ${input.typeKey}`);
  const fieldValues = validateTypeFields(type.fieldSchema, input.fieldValues);
  const serialNumber = canonicalSerial(type.key, input.serialNumber, input.source);
  const parentBySerial = input.parentSerial
    ? (
        await tx
          .select({ asset: s.assets, typeKey: s.assetTypes.key })
          .from(s.assets)
          .innerJoin(s.assetTypes, eq(s.assets.typeId, s.assetTypes.id))
          .where(eq(s.assetTypes.kitRole, "gateway"))
      ).filter((row) => {
        try {
          return row.asset.serialNumber === canonicalSerial(row.typeKey, input.parentSerial);
        } catch {
          return false;
        }
      })
    : [];
  if (!input.parentTag && parentBySerial.length > 1)
    throw new Error("More than one gateway has this serial. Use its asset tag instead.");
  const parent = input.parentTag
    ? await findUnitByTag(tx, input.parentTag)
    : (parentBySerial[0]?.asset ?? null);
  if (input.parentSerial && !parent) throw new Error("Parent Ambyte serial was not found");
  if (
    parent &&
    (type.kitRole !== "child" || (await findUnitType(tx, parent)).kitRole !== "gateway")
  )
    throw new Error("Only an Ambit or tracked accessory can attach to an Ambyte");
  if (parent) assertUsable(parent);
  const [asset] = await tx
    .insert(s.assets)
    .values({
      assetTag: `${type.labelPrefix}-${String(type.nextTag - 1).padStart(4, "0")}`,
      typeId: type.id,
      fieldValues,
      serialNumber,
      parentAssetId: null,
      homeLocationId: input.homeLocationId,
      hwRevision: input.hwRevision || null,
      fwVersion: input.fwVersion || null,
      notes: input.notes || null,
      supplier: input.supplier || null,
      purchaseDate: input.purchaseDate,
    })
    .returning();
  await writeEvent(tx, actor.id, "registered", asset.id, {
    serialNumber,
    type: type.key,
    fieldValues,
  });
  if (parent) warnings.push(...(await changeKitMembership(tx, actor.id, asset, parent)));
  return asset;
}
