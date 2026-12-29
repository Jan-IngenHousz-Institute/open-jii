import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { getMeasurements } from "~/shared/db/measurements-storage";
import type { Measurement } from "~/shared/db/measurements-storage";

export async function exportMeasurementsToFile(): Promise<void> {
  const [failedEntries, successfulEntries] = await Promise.all([
    getMeasurements("failed"),
    getMeasurements("successful"),
  ]);

  const measurements = [
    ...failedEntries.map(({ id, data }) => ({
      key: id,
      status: "unsynced" as const,
      timestamp: data.metadata.timestamp,
      experimentName: data.metadata.experimentName,
      data,
    })),
    ...successfulEntries.map(({ id, data }) => ({
      key: id,
      status: "synced" as const,
      timestamp: data.metadata.timestamp,
      experimentName: data.metadata.experimentName,
      data,
    })),
  ];

  measurements.sort((a, b) => {
    const timeA = new Date(a.timestamp).getTime();
    const timeB = new Date(b.timestamp).getTime();
    return timeB - timeA;
  });

  const exportData = {
    exportedAt: new Date().toISOString(),
    totalCount: measurements.length,
    syncedCount: successfulEntries.length,
    unsyncedCount: failedEntries.length,
    measurements,
  };

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const fileName = `measurements-export-${timestamp}.json`;

  const file = new File(Paths.cache, fileName);
  file.create();
  await file.write(JSON.stringify(exportData, null, 2));

  await Sharing.shareAsync(file.uri, {
    mimeType: "application/json",
    dialogTitle: "Export Measurements",
  });
}

export function createUnsavedMeasurementsExport(measurements: Measurement[], dialogTitle: string) {
  let completed: File | undefined;

  return async () => {
    // A failed share can be retried without finding room for a second copy.
    if (!completed?.exists) completed = await writeUnsavedMeasurements(measurements);
    await Sharing.shareAsync(completed.uri, { mimeType: "application/json", dialogTitle });
  };
}

async function writeUnsavedMeasurements(measurements: Measurement[]): Promise<File> {
  const exportData = {
    exportedAt: new Date().toISOString(),
    totalCount: measurements.length,
    syncedCount: 0,
    unsyncedCount: measurements.length,
    measurements: measurements.map((data) => ({
      status: "unsynced" as const,
      timestamp: data.metadata.timestamp,
      experimentName: data.metadata.experimentName,
      data,
    })),
  };

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const fileName = `measurement-rescue-${timestamp}.json`;

  const file = new File(Paths.cache, fileName);
  file.create();
  try {
    await file.write(JSON.stringify(exportData, null, 2));
    return file;
  } catch (error) {
    // A full disk can leave a partial file that takes up the space needed for a retry.
    if (file.exists) file.delete();
    throw error;
  }
}
