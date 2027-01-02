import { fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StoredMeasurement } from "~/shared/db/measurements-storage";

import { FailedUploadPanel } from "./failed-upload-panel";

const state = vi.hoisted(() => ({
  push: vi.fn<(href: unknown) => void>(),
  uploadOne: vi.fn<(id: string) => Promise<void>>(),
  exportOne: vi.fn<(data: unknown, title: string) => Promise<void>>(),
  toastError: vi.fn<(message: string) => void>(),
  stored: vi.fn<(id: string) => Promise<unknown>>(),
}));

vi.mock("expo-router", () => ({ router: { push: (href: unknown) => state.push(href) } }));
vi.mock("sonner-native", () => ({ toast: { error: (m: string) => state.toastError(m) } }));
vi.mock("~/features/recent-measurements/hooks/use-measurements", () => ({
  useMeasurements: () => ({ uploadOne: state.uploadOne }),
}));
vi.mock("~/features/recent-measurements/services/export-measurements", () => ({
  createUnsavedMeasurementsExport:
    ([data]: unknown[], title: string) =>
    () =>
      state.exportOne(data, title),
}));
vi.mock("~/shared/db/measurements-storage", () => ({
  getMeasurement: (id: string) => state.stored(id),
}));
vi.mock("~/shared/measurements/measurement-topic", () => ({
  parseMeasurementTopic: (topic: string) => ({ experimentId: topic.split("/")[3] }),
}));
vi.mock("~/shared/ui/hooks/use-theme-colors", () => ({ useThemeColors: () => ({}) }));
vi.mock("~/shared/i18n", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const MEASUREMENT: StoredMeasurement = {
  id: "m1",
  status: "failed",
  data: {
    topic: "experiment/data_ingest/v1/exp-1/mobile/1/phone",
    measurementResult: {},
    metadata: { experimentName: "E", protocolName: "P", timestamp: "2026-01-01T10:00:00Z" },
  },
};
const OPEN = "recentMeasurements:failedPanel.openExperiment";

const onDone = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  state.uploadOne.mockResolvedValue(undefined);
  state.exportOne.mockResolvedValue(undefined);
  state.stored.mockResolvedValue(MEASUREMENT);
});

describe("FailedUploadPanel", () => {
  it("exports this one reading under the name of the button", async () => {
    render(<FailedUploadPanel measurement={MEASUREMENT} reason="Rejected" onDone={onDone} />);

    fireEvent.press(screen.getByText("recentMeasurements:failedPanel.export"));

    await vi.waitFor(() =>
      expect(state.exportOne).toHaveBeenCalledWith(
        MEASUREMENT.data,
        "recentMeasurements:failedPanel.export",
      ),
    );
    expect(state.stored).toHaveBeenCalledWith("m1");
    expect(onDone).not.toHaveBeenCalled();
  });

  it("says so when the export failed", async () => {
    state.exportOne.mockRejectedValue(new Error("no space"));
    render(<FailedUploadPanel measurement={MEASUREMENT} reason="Rejected" onDone={onDone} />);

    fireEvent.press(screen.getByText("recentMeasurements:failedPanel.export"));

    await vi.waitFor(() =>
      expect(state.toastError).toHaveBeenCalledWith("recentMeasurements:alerts.exportError"),
    );
  });

  it("says so when the reading can no longer be read, and exports no older copy", async () => {
    state.stored.mockResolvedValue(null);
    render(<FailedUploadPanel measurement={MEASUREMENT} reason="Rejected" onDone={onDone} />);

    fireEvent.press(screen.getByText("recentMeasurements:failedPanel.export"));

    await vi.waitFor(() =>
      expect(state.toastError).toHaveBeenCalledWith("recentMeasurements:alerts.exportError"),
    );
    expect(state.exportOne).not.toHaveBeenCalled();
  });

  it("tries again and closes", () => {
    render(<FailedUploadPanel measurement={MEASUREMENT} reason={null} onDone={onDone} />);

    fireEvent.press(screen.getByText("recentMeasurements:failedPanel.retry"));

    expect(state.uploadOne).toHaveBeenCalledWith("m1");
    expect(onDone).toHaveBeenCalledOnce();
  });

  it("leads to the experiment when access was lost, to ask for it again", () => {
    render(<FailedUploadPanel measurement={MEASUREMENT} reason="Forbidden" onDone={onDone} />);

    fireEvent.press(screen.getByText(OPEN));

    expect(onDone).toHaveBeenCalledOnce();
    expect(state.push).toHaveBeenCalledWith("/discover/exp-1");
  });

  it("does not offer that for a failure that access would not solve", () => {
    render(<FailedUploadPanel measurement={MEASUREMENT} reason="Timeout" onDone={onDone} />);

    expect(screen.queryByText(OPEN)).toBeNull();
  });
});
