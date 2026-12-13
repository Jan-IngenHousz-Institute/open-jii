import { and, eq, inArray } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import * as s from "../../../../db/schema.ts";
import { requireRole } from "../../../identity/core/rules/auth-policy.ts";
import { assertKitRoleRequirements } from "../../core/rules/kit-role-policy.ts";
import { writeEvent } from "./register-events.server.ts";
export async function changeTypeKitRole(
  tx: Transaction,
  actor: string,
  typeId: string,
  role: "gateway" | "child" | "none",
  reason: string,
) {
  const [authority] = await tx.select().from(s.user).where(eq(s.user.id, actor));
  const [closed] = await tx
    .select()
    .from(s.accountClosures)
    .where(eq(s.accountClosures.userId, actor));
  if (!authority || authority.banned || authority.accessStatus !== "approved" || closed)
    throw new Error("A current approved administrator is required to change kit roles");
  requireRole(authority.role, "admin");
  if (!reason.trim()) throw new Error("A reason is required to change a kit role");
  const [type] = await tx.select().from(s.assetTypes).where(eq(s.assetTypes.id, typeId));
  if (!type) throw new Error("Type was not found");
  if (type.kitRole === role) return;
  assertKitRoleRequirements(await tx.select().from(s.kitRules), type.key, role);
  const units = await tx.select().from(s.assets).where(eq(s.assets.typeId, typeId));
  if (type.kitRole === "gateway") {
    const children = units.length
      ? await tx
          .select()
          .from(s.assets)
          .where(
            inArray(
              s.assets.parentAssetId,
              units.map((unit) => unit.id),
            ),
          )
      : [];
    const custody = units.length
      ? await tx
          .select()
          .from(s.allocations)
          .where(
            and(
              inArray(
                s.allocations.assetId,
                units.map((unit) => unit.id),
              ),
              eq(s.allocations.status, "active"),
            ),
          )
      : [];
    if (children.length || custody.length)
      throw new Error(
        "Detach all children and return active kit custody before changing a gateway role",
      );
  }
  if (type.kitRole === "child" && units.some((unit) => unit.parentAssetId))
    throw new Error("Detach every unit before changing its kit-child role");
  await tx.update(s.assetTypes).set({ kitRole: role }).where(eq(s.assetTypes.id, typeId));
  await writeEvent(tx, actor, "type_kit_role_changed", null, {
    typeId,
    before: type.kitRole,
    after: role,
    reason,
  });
}
