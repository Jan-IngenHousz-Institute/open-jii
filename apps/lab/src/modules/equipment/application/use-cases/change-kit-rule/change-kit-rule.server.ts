import { eq } from "drizzle-orm";

import type { Actor, Transaction } from "../../../../../common/transaction.server.ts";
import * as s from "../../../../../db/schema.ts";
import type { KitAdministrationData } from "../../../core/models/kit-administration.ts";
import { kitRuleSchema, kitRuleSetSchema } from "../../../core/models/kit-rule.ts";
import { assertKitRoleRequirements, mappingKitRole } from "../../../core/rules/kit-role-policy.ts";
import { fixedContinuousGuard } from "../../../core/rules/kit-rule-conditions.ts";
import type { readKitAdministrationSnapshot } from "../../../infrastructure/repositories/kit-administration.repository.server.ts";
import { changeTypeKitRole } from "../../services/kit-roles.server.ts";
import { writeEvent } from "../../services/register-events.server.ts";
export async function changeKitRule(
  tx: Transaction,
  actor: Actor,
  data: Extract<KitAdministrationData, { action: "rule" }>,
  before: Awaited<ReturnType<typeof readKitAdministrationSnapshot>>,
) {
  const previous = before.rules.find((row) => row.key === data.key);
  if (data.create ? !!previous : !previous)
    throw new Error(data.create ? "This rule key already exists" : "Rule was not found");
  if (data.create && !/^custom_[a-z0-9_]+$/.test(data.key))
    throw new Error("New rules need a custom rule key");
  const fixed = fixedContinuousGuard(data.key);
  if (fixed !== undefined && data.requiresContinuous !== fixed)
    throw new Error("The continuous-kit condition on default rules is fixed");
  const countRole = previous?.countRole ?? "none";
  const rule = kitRuleSchema.parse({ ...data, countRole });
  const target =
    data.itemKind === "asset_type" ? before.types.find((type) => type.key === data.itemKey) : null;
  if (data.itemKind === "asset_type" && !target)
    throw new Error("Choose an existing instrument type");
  if (
    data.itemKind === "consumable" &&
    !before.consumables.some((row) => row.key === data.itemKey && (!data.active || row.active))
  )
    throw new Error("Choose an active consumable for an active rule");
  const values = {
    order: rule.order,
    settings: rule.settings,
    condition: rule.condition,
    countRole,
    requiresContinuous: rule.requiresContinuous,
    itemKind: rule.itemKind,
    assetTypeKey: rule.itemKind === "asset_type" ? rule.itemKey : null,
    consumableKey: rule.itemKind === "consumable" ? rule.itemKey : null,
    unmappedTypeKey: null,
    mappingIssue: null,
    basis: rule.basis,
    quantity: rule.quantity,
    reason: rule.reason,
    active: rule.active,
  };
  const rows = [
    ...before.rules.filter((row) => row.key !== data.key),
    { key: data.key, ...values },
  ];
  if (rows.length > 100) throw new Error("At most 100 kit rules can be configured");
  const mapped = rows
    .filter((row) => row.unmappedTypeKey === null)
    .map((row) => ({
      ...row,
      itemKey: row.assetTypeKey ?? row.consumableKey,
    }));
  const checked = kitRuleSetSchema.parse(mapped);
  const mappingChanged =
    !!target &&
    (!previous ||
      previous.itemKind !== "asset_type" ||
      previous.assetTypeKey !== target.key ||
      previous.unmappedTypeKey !== null);
  const role = mappingKitRole({ key: data.key, countRole });
  if (target && role && (mappingChanged || data.active)) {
    // Validate the prospective rule set before any physical-role write.
    assertKitRoleRequirements(rows, target.key, role);
    if (!mappingChanged && data.active)
      assertKitRoleRequirements([{ key: data.key, ...values }], target.key, target.kitRole);
  }
  const kitOnlyTypes = new Set(
    checked.filter((row) => row.active && row.countRole === "ambit").map((row) => row.itemKey),
  );
  kitOnlyTypes.add("ambit");
  if (
    checked.some(
      (row) =>
        row.active && ["ambyte", "router"].includes(row.countRole) && kitOnlyTypes.has(row.itemKey),
    )
  )
    throw new Error("Map kit-only Ambits and requested gateways or routers to separate types");
  if (mappingChanged) {
    if (!data.mappingConfirmed)
      throw new Error("Confirm the type mapping and its kit-role effect before saving");
    if (role === "gateway" && target.kitRole === "child")
      throw new Error(
        "A gateway rule cannot be mapped onto a kit-child type. Choose another type or change its role on Types first.",
      );
    if (role)
      await changeTypeKitRole(
        tx,
        actor.id,
        target.id,
        role,
        data.changeReason || `Mapped kit rule ${data.key} to ${target.name}`,
      );
  }
  const [saved] = data.create
    ? await tx
        .insert(s.kitRules)
        .values({
          key: data.key,
          ...values,
          updatedAt: new Date(),
          updatedBy: actor.id,
        })
        .returning()
    : await tx
        .update(s.kitRules)
        .set({ ...values, updatedAt: new Date(), updatedBy: actor.id })
        .where(eq(s.kitRules.key, data.key))
        .returning();
  await writeEvent(tx, actor.id, "kit_rule_changed", null, {
    ruleKey: data.key,
    before: previous ?? null,
    after: { ...saved, updatedAt: saved.updatedAt.toISOString() },
    reason: data.changeReason,
    mappingConfirmed: mappingChanged && data.mappingConfirmed,
  });
}
