// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { shareAsync } from "expo-sharing";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readingPreviewKey } from "~/shared/hooks/use-reading-preview";
import { initI18n, setLanguage } from "~/shared/i18n";
import { useLastSavedStore } from "~/shared/stores/last-saved-store";
import { showAlert } from "~/shared/ui/AlertDialog";

import { useMeasurementUpload } from "./use-measurement-upload";

const { saveMeasurement, enqueueMany, saveReadingPreview, writeFile, deleteFile } = vi.hoisted(
  () => ({
    saveReadingPreview: vi.fn(() => Promise.resolve()),
    saveMeasurement: vi.fn(),
    enqueueMany: vi.fn(),
    writeFile: vi.fn(),
    deleteFile: vi.fn(),
  }),
);

vi.mock("~/features/recent-measurements/hooks/use-measurements", () => ({
  useMeasurements: () => ({ saveMeasurement }),
}));
vi.mock("~/shared/db/reading-previews", () => ({ saveReadingPreview, getReadingPreview: vi.fn() }));
vi.mock("~/shared/composition/upload", () => ({
  getOutbox: () => ({ enqueueMany }),
}));
// Keeps the environment store out; the template shape is all that matters.
vi.mock("~/shared/stores/device-identity-store", () => ({
  whenDeviceIdentityLoaded: () => Promise.resolve(),
}));
vi.mock("~/shared/measurements/measurement-topic", () => ({
  getMeasurementMqttTopic: ({ experimentId }: { experimentId: string }) => `topic/${experimentId}`,
}));
vi.mock("~/shared/db/measurements-storage", () => ({ getMeasurements: vi.fn() }));
vi.mock("expo-file-system", () => ({
  File: class {
    uri = "file:///cache/rescue.json";
    exists = false;
    create() {
      this.exists = true;
    }
    write = writeFile;
    delete() {
      deleteFile();
      this.exists = false;
    }
  },
  Paths: { cache: "/cache" },
}));
vi.mock("expo-sharing", () => ({ shareAsync: vi.fn() }));
vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("expo-device", () => ({
  modelName: "SM-A165F",
  manufacturer: "samsung",
  osName: "samsung/a16nseea/a16:16/build:user/release-keys",
  osVersion: "16",
}));
vi.mock("expo-application", () => ({ nativeApplicationVersion: "2.73.2" }));
vi.mock("~/shared/ui/AlertDialog", () => ({ showAlert: vi.fn() }));
vi.mock("sonner-native", () => ({ toast: { error: vi.fn() } }));
// Keeps expo-location (and expo internals that need __DEV__) out of jsdom.
vi.mock("~/shared/location/measurement-location", () => ({
  getMeasurementLocation: vi.fn(() => Promise.resolve(null)),
}));

const SHARED = {
  timestamp: "2026-04-20T10:00:00.000Z",
  timezone: "Europe/Amsterdam",
  experimentName: "Trial",
  experimentId: "exp-1",
  protocolId: "proto-shared",
  protocolName: "Shared",
  userId: "user-1",
  macro: null,
  questions: [],
  workbookRunId: "run-attempt-1",
  workbookVersionId: "version-1",
};

type SavedCall = [
  {
    topic: string;
    measurementResult: {
      workbook_run_id?: string;
      protocol_id?: string;
      workbook_version_id?: string;
      macro_context?: string;
      device_family?: string;
      device_firmware?: string;
    };
    metadata: { protocolName: string };
  },
  string,
];

describe("useMeasurementUpload", () => {
  let client: QueryClient;
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

  beforeEach(() => {
    client = new QueryClient();
    vi.clearAllMocks();
    let n = 0;
    saveMeasurement.mockImplementation(() => Promise.resolve(`saved-${++n}`));
  });

  it("keeps each device's own preview on the phone and out of the payload", async () => {
    const { result } = renderHook(() => useMeasurementUpload(), { wrapper });
    const first = { value: { name: "Phi2", value: "0.68" } };

    await act(async () => {
      await result.current.uploadMeasurements({
        ...SHARED,
        results: [
          { rawMeasurement: { a: 1 }, device: { id: "d1", name: "A" }, preview: first },
          { rawMeasurement: { b: 2 }, device: { id: "d2", name: "B" } },
        ],
      });
    });

    expect(saveReadingPreview.mock.calls).toEqual([["saved-1", first]]);
    expect(client.getQueryData(readingPreviewKey("saved-1"))).toEqual(first);
    expect(client.getQueryData(readingPreviewKey("saved-2"))).toBeUndefined();
    expect(JSON.stringify(saveMeasurement.mock.calls)).not.toContain("0.68");
    expect(useLastSavedStore.getState().ids).toEqual(["saved-1", "saved-2"]);
  });

  it("publishes each result on ITS protocol topic while sharing one workbook_run_id", async () => {
    const { result } = renderHook(() => useMeasurementUpload(), { wrapper });

    await act(async () => {
      await result.current.uploadMeasurements({
        ...SHARED,
        workbookVersionId: "version-1",
        results: [
          {
            rawMeasurement: { a: 1 },
            device: {
              id: "d1",
              name: "A",
              family: "multispeq",
              firmwareVersion: "2.311",
            },
            protocolId: "proto-a",
            protocolName: "Proto A",
            macroContext: { measurement: { a: 1 } },
          },
          {
            rawMeasurement: { b: 2 },
            device: { id: "d2", name: "B", family: "minipar", firmwareVersion: "1.04" },
            protocolId: "proto-b",
            protocolName: "Proto B",
          },
          // No per-result protocol: falls back to the batch-level one.
          { rawMeasurement: { c: 3 }, device: { id: "d3", name: "C" } },
        ],
      });
    });

    const calls = saveMeasurement.mock.calls as SavedCall[];
    // One lean topic per experiment; per-result attribution rides the payload.
    expect(calls.map(([m]) => m.topic)).toEqual(["topic/exp-1", "topic/exp-1", "topic/exp-1"]);
    expect(calls.map(([m]) => m.measurementResult.protocol_id)).toEqual([
      "proto-a",
      "proto-b",
      "proto-shared",
    ]);
    expect(calls.map(([m]) => m.metadata.protocolName)).toEqual(["Proto A", "Proto B", "Shared"]);
    expect(calls.map(([m]) => m.measurementResult.device_firmware)).toEqual([
      "2.311",
      "1.04",
      undefined,
    ]);
    expect(calls.map(([m]) => m.measurementResult.device_family)).toEqual([
      "multispeq",
      "minipar",
      undefined,
    ]);

    for (const [measurement, status] of calls) {
      expect(status).toBe("pending");
      expect(measurement.measurementResult).toMatchObject({
        client_model: "SM-A165F",
        client_manufacturer: "samsung",
        client_os: "Android",
        client_os_version: "16",
        client_app_version: "2.73.2",
      });
    }

    const runIds = calls.map(([m]) => m.measurementResult.workbook_run_id);
    expect(runIds).toEqual(["run-attempt-1", "run-attempt-1", "run-attempt-1"]);
    expect(calls[0][0].measurementResult).toMatchObject({
      workbook_version_id: "version-1",
      // ctx held this result's own measurement, so the upload marks it instead
      // of repeating it.
      macro_context: JSON.stringify({ measurement: { $macroInput: true } }),
    });

    expect(enqueueMany).toHaveBeenCalledWith(["saved-1", "saved-2", "saved-3"]);
  });

  it("stamps the attempt workbook_run_id for a single-device round", async () => {
    const { result } = renderHook(() => useMeasurementUpload(), { wrapper });

    await act(async () => {
      await result.current.uploadMeasurements({
        ...SHARED,
        results: [{ rawMeasurement: { a: 1 }, device: { id: "d1", name: "A" } }],
      });
    });

    const [measurement] = saveMeasurement.mock.calls[0] as SavedCall;
    expect(measurement.topic).toBe("topic/exp-1");
    expect(measurement.measurementResult).toMatchObject({ protocol_id: "proto-shared" });
    expect(measurement.measurementResult.workbook_run_id).toBe("run-attempt-1");
  });

  describe("when readings cannot be saved", () => {
    const sensors = ["d1", "d2", "d3"];

    beforeEach(async () => {
      await initI18n();
      await setLanguage("en-US");
    });

    const accept = async (deviceIds: string[], unsaveable: string[]) => {
      saveMeasurement.mockImplementation(
        ({ measurementResult }: { measurementResult: { device_id: string } }) =>
          unsaveable.includes(measurementResult.device_id)
            ? Promise.reject(new Error("database or disk is full"))
            : Promise.resolve(`saved-${measurementResult.device_id}`),
      );
      const { result } = renderHook(() => useMeasurementUpload(), { wrapper });
      let outcome: unknown = "saved";
      await act(async () => {
        await result.current
          .uploadMeasurements({
            ...SHARED,
            results: deviceIds.map((id) => ({
              rawMeasurement: { reading: id },
              device: { id, name: id },
            })),
          })
          .catch((err: unknown) => (outcome = err));
      });
      return outcome;
    };

    const saveToFile = async (label = "Save to File") => {
      const [, , buttons] = vi.mocked(showAlert).mock.lastCall ?? [];
      await act(() => {
        buttons?.find(({ text }) => text === label)?.onPress?.();
        return Promise.resolve();
      });
    };

    const fileContent = () => {
      const file = JSON.parse(writeFile.mock.lastCall?.[0]) as {
        totalCount: number;
        unsyncedCount: number;
        measurements: { data: { measurementResult: { device_id: string } } }[];
      };
      return {
        totalCount: file.totalCount,
        unsyncedCount: file.unsyncedCount,
        devices: file.measurements.map(({ data }) => data.measurementResult.device_id),
      };
    };

    it.each([
      {
        name: "two of three",
        unsaveable: ["d1", "d3"],
        queued: ["saved-d2"],
        message: "Could not save 2 measurements.",
      },
      {
        name: "one of three",
        unsaveable: ["d2"],
        queued: ["saved-d1", "saved-d3"],
        message: "Could not save 1 measurement.",
      },
      {
        name: "all three",
        unsaveable: sensors,
        queued: [],
        message: "Could not save 3 measurements.",
      },
    ])(
      "offers one file with every unsaved reading: $name",
      async ({ unsaveable, queued, message }) => {
        const outcome = await accept(sensors, unsaveable);

        expect(showAlert).toHaveBeenCalledOnce();
        expect(showAlert).toHaveBeenCalledWith(
          expect.any(String),
          expect.stringContaining(message),
          expect.any(Array),
          { dismissible: false },
        );
        expect(enqueueMany).toHaveBeenCalledExactlyOnceWith(queued);
        // The caller keeps the step open on a rejection and moves on otherwise.
        expect(outcome).toEqual(
          queued.length > 0 ? "saved" : new Error("database or disk is full"),
        );

        await saveToFile();

        expect(fileContent()).toEqual({
          totalCount: unsaveable.length,
          unsyncedCount: unsaveable.length,
          devices: unsaveable,
        });
        expect(showAlert).toHaveBeenCalledOnce();
      },
    );

    it("shows no message when every reading is saved", async () => {
      expect(await accept(sensors, [])).toBe("saved");

      expect(showAlert).not.toHaveBeenCalled();
      expect(enqueueMany).toHaveBeenCalledExactlyOnceWith(["saved-d1", "saved-d2", "saved-d3"]);
    });

    it("speaks Dutch in the message and the share sheet", async () => {
      await setLanguage("nl-NL");
      await accept(sensors, ["d1", "d3"]);

      expect(vi.mocked(showAlert).mock.lastCall?.[1]).toContain("Kon 2 metingen niet opslaan.");

      await saveToFile("Opslaan als bestand");

      expect(shareAsync).toHaveBeenCalledExactlyOnceWith(
        expect.any(String),
        expect.objectContaining({ dialogTitle: "Opslaan als bestand" }),
      );
    });

    it("releases the partial file so a retry needs room for only one file", async () => {
      let available = 100;
      let required = 0;
      writeFile.mockImplementationOnce((text: string) => {
        required = new TextEncoder().encode(text).length;
        available = 0;
        throw new Error("no space left on device");
      });
      deleteFile.mockImplementationOnce(() => {
        available += 100;
      });
      await accept(sensors, ["d1", "d3"]);
      await saveToFile();
      expect(shareAsync).not.toHaveBeenCalled();

      available += required - 100;
      writeFile.mockImplementationOnce((text: string) => {
        if (new TextEncoder().encode(text).length > available) {
          throw new Error("no space left on device");
        }
      });
      await saveToFile();
      expect(shareAsync).toHaveBeenCalledOnce();
      expect(deleteFile).toHaveBeenCalledOnce();
      expect(fileContent().devices).toEqual(["d1", "d3"]);
    });

    it("shares the completed file again without needing space for a second copy", async () => {
      vi.mocked(shareAsync).mockRejectedValueOnce(new Error("share failed"));
      await accept(sensors, ["d1", "d3"]);
      await saveToFile();
      expect(showAlert).toHaveBeenCalledTimes(2);
      await saveToFile();
      expect(shareAsync).toHaveBeenCalledTimes(2);
      expect(writeFile).toHaveBeenCalledOnce();
      expect(deleteFile).not.toHaveBeenCalled();
      expect(enqueueMany).toHaveBeenCalledExactlyOnceWith(["saved-d2"]);
    });

    it("brings the message back when the file cannot be written", async () => {
      writeFile.mockRejectedValueOnce(new Error("no space left on device"));
      await accept(sensors, ["d1", "d3"]);

      await saveToFile();

      expect(showAlert).toHaveBeenCalledTimes(2);
      const [first, second] = vi.mocked(showAlert).mock.calls;
      expect(second.slice(0, 2)).toEqual(first.slice(0, 2));
      expect(second[3]).toEqual({ dismissible: false });

      await saveToFile();

      expect(fileContent()).toMatchObject({ totalCount: 2, devices: ["d1", "d3"] });
      expect(showAlert).toHaveBeenCalledTimes(2);
      expect(enqueueMany).toHaveBeenCalledExactlyOnceWith(["saved-d2"]);
    });
  });
});
