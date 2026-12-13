import { desc, eq } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
export async function readTimeline(db: Database, tag: string) {
  const [asset] = await db.select().from(s.assets).where(eq(s.assets.assetTag, tag));
  if (!asset) throw new Error("Asset was not found");
  return db
    .select({
      id: s.events.id,
      assetId: s.events.assetId,
      ts: s.events.ts,
      kind: s.events.kind,
      actor: s.events.actor,
      payload: s.events.payload,
      actorName: s.user.name,
    })
    .from(s.events)
    .leftJoin(s.user, eq(s.events.actor, s.user.id))
    .where(eq(s.events.assetId, asset.id))
    .orderBy(desc(s.events.ts));
}
