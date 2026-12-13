import { eq } from "drizzle-orm";

import { domainTransaction } from "../../../../../common/transaction.server.ts";
import type { Actor } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { requireRole } from "../../../../identity/core/rules/auth-policy.ts";
import { assertUsable } from "../../../core/rules/unit-status.ts";
import {
  findUnitByTag,
  findUnitType,
} from "../../../infrastructure/repositories/units.repository.server.ts";
import { changeKitMembership } from "../../services/kit-membership.server.ts";
export function acceptObservedMembership(
  db: Database,
  actor: Actor,
  tag: string,
  observedAt: string,
) {
  requireRole(actor.role, "user");
  return domainTransaction(db, async (tx) => {
    const asset = await findUnitByTag(tx, tag);
    assertUsable(asset);
    const kind = (await findUnitType(tx, asset)).key;
    const stamp = kind === "ambyte" ? asset.attachmentsObservedAt : asset.parentObservedAt;
    if (!stamp || stamp.toISOString() !== observedAt)
      throw new Error("Telemetry membership changed; refresh before accepting it");
    const all = await tx
      .select({ asset: s.assets, kind: s.assetTypes.key })
      .from(s.assets)
      .innerJoin(s.assetTypes, eq(s.assets.typeId, s.assetTypes.id));
    const changed: string[] = [];
    if (kind === "ambit") {
      const parent = asset.observedParentSerial
        ? all.find(
            (row) => row.kind === "ambyte" && row.asset.serialNumber === asset.observedParentSerial,
          )?.asset
        : null;
      if (asset.observedParentSerial && !parent)
        throw new Error("Register the observed Ambyte before accepting its kit");
      await changeKitMembership(tx, actor.id, asset, parent ?? null);
      changed.push(asset.assetTag);
    } else if (kind === "ambyte") {
      const actual = new Set(asset.observedAttachedSerials);
      const children = all.filter(
        (row) => row.kind === "ambit" && actual.has(row.asset.serialNumber),
      );
      if (children.length !== actual.size)
        throw new Error("Register all observed Ambits before accepting this kit");
      const candidates = all.filter(
        (row) =>
          row.kind === "ambit" &&
          (row.asset.parentAssetId === asset.id || actual.has(row.asset.serialNumber)),
      );
      for (const { asset: child } of candidates) {
        const parent = actual.has(child.serialNumber) ? asset : null;
        if (
          child.parentObservedAt &&
          child.parentObservedAt > stamp &&
          (child.observedParentSerial ?? null) !== (parent?.serialNumber ?? null)
        )
          throw new Error(
            `Newer telemetry places ${child.assetTag} elsewhere; refresh its observed kit before accepting`,
          );
        if (child.parentAssetId === (parent?.id ?? null)) continue;
        await changeKitMembership(tx, actor.id, child, parent);
        changed.push(child.assetTag);
      }
    } else throw new Error("Only Ambyte and Ambit kits can be reconciled");
    return { tags: changed };
  });
}
