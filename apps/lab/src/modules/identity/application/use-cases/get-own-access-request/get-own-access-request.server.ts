import { eq } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
export async function ownAccessRequest(db: Database, userId: string) {
  const [request] = await db
    .select()
    .from(s.accessRequests)
    .where(eq(s.accessRequests.userId, userId));
  return request ?? null;
}
