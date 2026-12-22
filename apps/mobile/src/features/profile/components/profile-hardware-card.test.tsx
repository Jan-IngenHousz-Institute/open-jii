import { render, screen } from "@testing-library/react-native";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ProfileHardwareCard } from "./profile-hardware-card";

const NONE = { pending: 0, failed: 0, successful: 1 };
const phone = vi.hoisted(() => ({
  counts: {} as { counts?: object; unsyncedCount: number; isError: boolean },
}));

vi.mock("~/features/connection/hooks/use-device-connection", () => ({
  useConnectedDevice: () => ({ data: undefined }),
}));
vi.mock("~/features/connection/services/mobile-device-presentation", () => ({}));
vi.mock("~/features/connection/stores/use-device-sheet-store", () => ({
  useDeviceSheetStore: { getState: () => ({ open: vi.fn() }) },
}));
vi.mock("~/features/connection/stores/use-scanner-command-executor-store", () => ({
  useScannerCommandExecutorStore: () => undefined,
}));
vi.mock("~/features/recent-measurements/hooks/use-all-measurements", () => ({
  useAllMeasurements: () => ({
    measurements: [{ timestamp: "2026-01-01T10:00:00Z" }],
    isError: false,
  }),
  useMeasurementCounts: () => phone.counts,
}));
vi.mock("~/features/recent-measurements/hooks/use-export-measurements", () => ({
  useExportMeasurements: () => ({ exportMeasurements: vi.fn() }),
}));
vi.mock("~/shared/time/format-time-ago", () => ({ formatTimeAgo: () => "today" }));
vi.mock("~/shared/i18n", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const UPLOADED = "hardware.dataSyncSubAllSynced";

beforeEach(() => {
  phone.counts = { counts: NONE, unsyncedCount: 0, isError: false };
});

describe("ProfileHardwareCard", () => {
  it("says that everything is uploaded once the phone has counted", () => {
    render(<ProfileHardwareCard />);
    expect(screen.getByText(UPLOADED)).toBeTruthy();
  });

  it("does not say so while the count is not known", () => {
    phone.counts = { unsyncedCount: 0, isError: false };
    render(<ProfileHardwareCard />);
    expect(screen.queryByText(UPLOADED)).toBeNull();
  });

  it("says that the readings could not be loaded when the count failed", () => {
    phone.counts = { unsyncedCount: 0, isError: true };
    render(<ProfileHardwareCard />);
    expect(screen.queryByText(UPLOADED)).toBeNull();
    expect(screen.getByText("recentMeasurements:readError.title")).toBeTruthy();
  });
});
