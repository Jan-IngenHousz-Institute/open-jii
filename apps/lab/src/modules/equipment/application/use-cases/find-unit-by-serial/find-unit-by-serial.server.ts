import { and, eq, inArray } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import { assets, assetTypes } from "../../../../../db/schema.ts";
import { canonicalSerial } from "../../../core/rules/unit-identity.ts";

export async function resolveDeviceAsset(db: Database, identifier: string) {
  let serial: string;
  let kinds: string[];
  try {
    if (/^[0-9a-f]{2}(:[0-9a-f]{2}){3}$/i.test(identifier.trim())) {
      serial = canonicalSerial("multispeq", identifier);
      kinds = ["multispeq"];
    } else {
      serial = canonicalSerial("ambyte", identifier);
      kinds = ["ambyte", "ambit"];
    }
  } catch {
    return null;
  }
  const matches = await db
    .select({ assetTag: assets.assetTag })
    .from(assets)
    .innerJoin(assetTypes, eq(assets.typeId, assetTypes.id))
    .where(and(eq(assets.serialNumber, serial), inArray(assetTypes.key, kinds)))
    .limit(2);
  // A bare MAC cannot disambiguate an Ambit and Ambyte with the same identity.
  return matches.length === 1 ? matches[0].assetTag : null;
}
