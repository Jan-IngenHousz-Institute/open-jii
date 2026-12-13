import { and, eq, inArray } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import * as s from "../../../../db/schema.ts";
import type { Asset } from "../../core/models/unit.ts";
export async function findUnitByTag(tx: Transaction, tag: string) {
  const [asset] = await tx.select().from(s.assets).where(eq(s.assets.assetTag, tag));
  if (!asset) throw new Error(`Asset ${tag} was not found`);
  return asset;
}
export async function findUnitType(tx: Transaction, asset: Asset) {
  const [type] = await tx.select().from(s.assetTypes).where(eq(s.assetTypes.id, asset.typeId));
  if (!type) throw new Error("Unknown asset type");
  return type;
}
export async function selectUnits(
  tx: Transaction,
  tags: string[],
  includeChildren = false,
  excluded: string[] = [],
) {
  const roots = await tx
    .select()
    .from(s.assets)
    .where(inArray(s.assets.assetTag, [...new Set(tags)]));
  if (roots.length !== new Set(tags).size)
    throw new Error("One or more selected asset tags were not found");
  const children = includeChildren
    ? await tx
        .select()
        .from(s.assets)
        .where(
          inArray(
            s.assets.parentAssetId,
            roots.map((asset) => asset.id),
          ),
        )
    : [];
  const units = [
    ...new Map([...roots, ...children].map((asset) => [asset.id, asset])).values(),
  ].filter((asset) => !excluded.includes(asset.assetTag));
  if (!units.length) throw new Error("Select at least one unit");
  return units;
}
export async function findLocation(tx: Transaction, id: string) {
  const [place] = await tx.select().from(s.locations).where(eq(s.locations.id, id));
  if (!place) throw new Error("Location was not found");
  return place;
}
export async function findActiveCustody(tx: Transaction, asset: Asset) {
  const [allocation] = await tx
    .select()
    .from(s.allocations)
    .where(and(eq(s.allocations.assetId, asset.id), eq(s.allocations.status, "active")));
  return allocation;
}
