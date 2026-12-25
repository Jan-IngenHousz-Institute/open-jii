import * as Sharing from "expo-sharing";
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  exportMeasurementsToFile,
  exportUnsavedMeasurementsToFile,
} from "~/features/recent-measurements/services/export-measurements";
import { getMeasurements } from "~/shared/db/measurements-storage";

const mockCreate = vi.fn();
const mockWrite = vi.fn();

vi.mock("expo-file-system", () => {
  const MockFile = vi.fn(function (this: any) {
    this.create = mockCreate;
    this.write = mockWrite;
    this.uri = "file:///cache/test-file.json";
  });
  return { File: MockFile, Paths: { cache: "/cache" } };
});

vi.mock("expo-sharing", () => ({
  shareAsync: vi.fn(),
}));

vi.mock("~/shared/db/measurements-storage", () => ({
  getMeasurements: vi.fn().mockResolvedValue([]),
}));

const mockGetMeasurements = vi.mocked(getMeasurements);

const mockStoredMeasurement = (
  overrides?: Partial<{ experimentName: string; timestamp: string }>,
) => ({
  topic: "test/topic",
  measurementResult: { value: 42 },
  metadata: {
    experimentName: overrides?.experimentName ?? "Test Experiment",
    protocolName: "protocol-1",
    timestamp: overrides?.timestamp ?? "2026-03-02T10:00:00.000Z",
  },
});

describe("exportMeasurementsToFile", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetMeasurements.mockResolvedValue([]);
  });

  it("creates and writes a file with correct counts", async () => {
    mockGetMeasurements
      .mockResolvedValueOnce([{ id: "failed-1", status: "failed", data: mockStoredMeasurement() }])
      .mockResolvedValueOnce([
        { id: "synced-1", status: "successful", data: mockStoredMeasurement() },
      ]);

    await exportMeasurementsToFile();

    const writtenData = JSON.parse(mockWrite.mock.calls[0][0]);
    expect(writtenData.totalCount).toBe(2);
    expect(writtenData.unsyncedCount).toBe(1);
    expect(writtenData.syncedCount).toBe(1);
  });

  it("marks failed entries as unsynced and successful as synced", async () => {
    mockGetMeasurements
      .mockResolvedValueOnce([
        {
          id: "failed-1",
          status: "failed",
          data: mockStoredMeasurement({ experimentName: "Exp A" }),
        },
      ])
      .mockResolvedValueOnce([
        {
          id: "synced-1",
          status: "successful",
          data: mockStoredMeasurement({ experimentName: "Exp B" }),
        },
      ]);

    await exportMeasurementsToFile();

    const writtenData = JSON.parse(mockWrite.mock.calls[0][0]);
    const unsynced = writtenData.measurements.find(
      (m: { status: string }) => m.status === "unsynced",
    );
    const synced = writtenData.measurements.find((m: { status: string }) => m.status === "synced");

    expect(unsynced.experimentName).toBe("Exp A");
    expect(synced.experimentName).toBe("Exp B");
  });

  it("sorts measurements newest first", async () => {
    mockGetMeasurements
      .mockResolvedValueOnce([
        {
          id: "old",
          status: "failed",
          data: mockStoredMeasurement({ timestamp: "2026-01-01T00:00:00.000Z" }),
        },
        {
          id: "new",
          status: "failed",
          data: mockStoredMeasurement({ timestamp: "2026-03-01T00:00:00.000Z" }),
        },
      ])
      .mockResolvedValueOnce([]);

    await exportMeasurementsToFile();

    const writtenData = JSON.parse(mockWrite.mock.calls[0][0]);
    expect(writtenData.measurements[0].timestamp).toBe("2026-03-01T00:00:00.000Z");
    expect(writtenData.measurements[1].timestamp).toBe("2026-01-01T00:00:00.000Z");
  });

  it("opens the native share dialog with correct options", async () => {
    await exportMeasurementsToFile();

    expect(Sharing.shareAsync).toHaveBeenCalledWith("file:///cache/test-file.json", {
      mimeType: "application/json",
      dialogTitle: "Export Measurements",
    });
  });

  it("uses an export filename pattern", async () => {
    const { File } = await import("expo-file-system");

    await exportMeasurementsToFile();

    const constructorCall = vi.mocked(File).mock.calls[vi.mocked(File).mock.calls.length - 1];
    expect(constructorCall[1]).toMatch(/^measurements-export-/);
  });

  it("handles empty storage without throwing", async () => {
    await expect(exportMeasurementsToFile()).resolves.toBeUndefined();

    const writtenData = JSON.parse(mockWrite.mock.calls[0][0]);
    expect(writtenData.totalCount).toBe(0);
    expect(writtenData.measurements).toHaveLength(0);
  });
});

const mockMeasurement = {
  topic: "test/topic",
  measurementResult: { value: 42 },
  metadata: {
    experimentName: "Test Experiment",
    protocolName: "protocol-1",
    timestamp: "2026-03-02T10:00:00.000Z",
  },
};

describe("exportUnsavedMeasurementsToFile", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("creates a file with the measurement data", async () => {
    await exportUnsavedMeasurementsToFile([mockMeasurement], "Save to File");

    expect(mockCreate).toHaveBeenCalled();
    expect(mockWrite).toHaveBeenCalled();

    const writtenData = JSON.parse(mockWrite.mock.calls[0][0]);
    expect(writtenData.totalCount).toBe(1);
    expect(writtenData.unsyncedCount).toBe(1);
    expect(writtenData.syncedCount).toBe(0);
    expect(writtenData.measurements).toHaveLength(1);
    expect(writtenData.measurements[0].status).toBe("unsynced");
    expect(writtenData.measurements[0].data).toEqual(mockMeasurement);
  });

  it("opens the native share dialog with correct options", async () => {
    await exportUnsavedMeasurementsToFile([mockMeasurement], "Save to File");

    expect(Sharing.shareAsync).toHaveBeenCalledWith("file:///cache/test-file.json", {
      mimeType: "application/json",
      dialogTitle: "Save to File",
    });
  });

  it("uses a rescue filename pattern", async () => {
    const { File } = await import("expo-file-system");

    await exportUnsavedMeasurementsToFile([mockMeasurement], "Save to File");

    const constructorCall = vi.mocked(File).mock.calls[vi.mocked(File).mock.calls.length - 1];
    expect(constructorCall[1]).toMatch(/^measurement-rescue-/);
  });
});
