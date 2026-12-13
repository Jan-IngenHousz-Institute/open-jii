import type { Database } from "../../../../db/client.server";
import type { notificationOutbox } from "../../../../db/schema";

export type Delivery = (
	row: typeof notificationOutbox.$inferSelect,
	signal?: AbortSignal,
	reader?: Pick<Database, "select">,
) => Promise<"sent" | "skipped">;
