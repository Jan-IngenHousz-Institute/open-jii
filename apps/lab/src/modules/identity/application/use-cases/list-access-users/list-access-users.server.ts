import { eq, ilike } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
export async function listAccessUsers(db: Database, offset: number, search: string) {
  const rows = await db
    .select({ user: s.user, request: s.accessRequests })
    .from(s.user)
    .leftJoin(s.accessRequests, eq(s.user.id, s.accessRequests.userId))
    .where(search ? ilike(s.user.email, `%${search}%`) : undefined)
    .orderBy(s.user.name)
    .limit(50)
    .offset(offset);
  // Do not expose auth credentials or sessions in the administrative list.
  return rows.map(({ user, request }) => ({
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    banned: user.banned,
    accessStatus: user.accessStatus,
    request,
  }));
}
