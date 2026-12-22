import { SQLiteStorage } from "expo-sqlite/kv-store";
import { getMeasurementIds } from "~/shared/db/measurements-storage";
import { MEASUREMENT_STATUSES } from "~/shared/db/schema";
import type { ReadingPreview } from "~/shared/measurements/reading-preview";
import { createLogger } from "~/shared/observability/logger";

const log = createLogger("reading-previews");

// A display cache in a file of its own: losing it costs a small curve in a
// list, so nothing here may ever get in the way of saving or uploading.
const storage = new SQLiteStorage("reading-previews.db");

export async function saveReadingPreview(id: string, preview: ReadingPreview): Promise<void> {
  try {
    await storage.setItemAsync(id, JSON.stringify(preview));
  } catch (error) {
    log.warn("Could not save preview", { err: (error as Error)?.message });
  }
}

export async function getReadingPreview(id: string): Promise<ReadingPreview | null> {
  try {
    const stored = await storage.getItemAsync(id);
    return stored ? (JSON.parse(stored) as ReadingPreview) : null;
  } catch (error) {
    log.warn("Could not read preview", { err: (error as Error)?.message });
    return null;
  }
}

/** Drops the previews of readings that are no longer on this phone. */
export async function pruneReadingPreviews(): Promise<void> {
  try {
    // Keys first: a reading saved in between is then only in the second list.
    const keys = await storage.getAllKeysAsync();
    const ids = new Set(await getMeasurementIds(MEASUREMENT_STATUSES));
    for (const key of keys) if (!ids.has(key)) await storage.removeItemAsync(key);
  } catch (error) {
    log.warn("Could not prune previews", { err: (error as Error)?.message });
  }
}
