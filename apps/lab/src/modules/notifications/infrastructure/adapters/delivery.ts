import type { Database } from "../../../../db/client.server.ts";
import type { notificationOutbox } from "../../../../db/schema.ts";

export type Delivery = (
  row: typeof notificationOutbox.$inferSelect,
  signal?: AbortSignal,
  reader?: Pick<Database, "select">,
) => Promise<"sent" | "skipped">;
