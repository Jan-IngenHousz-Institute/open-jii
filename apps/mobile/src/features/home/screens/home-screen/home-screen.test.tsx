import { fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { Linking } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { HomeScreen } from "./home-screen";

const phone = vi.hoisted(() => ({
  today: { readings: [] as unknown[], isLoading: false, isError: false, retry: vi.fn() },
  counts: {
    counts: undefined as object | undefined,
    unsyncedCount: 0,
    totalCount: 0,
    isError: false,
  },
  alert: vi.fn(),
  alerts: [] as object[],
  detail: { kind: "none" },
  modals: vi.fn<(props: { state: object }) => void>(),
  dismissTo: vi.fn<(href: string) => void>(),
}));

vi.mock("@tanstack/react-query", () => ({ useIsFetching: () => 0 }));
vi.mock("expo-router", () => ({
  useIsFocused: () => true,
  useRouter: () => ({ dismissTo: phone.dismissTo, push: vi.fn() }),
  useScrollToTop: vi.fn(),
}));
vi.mock("expo-status-bar", async () => {
  const { View } = await import("react-native");
  return { StatusBar: ({ style }: { style: string }) => <View testID={`status-bar-${style}`} /> };
});
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0 }) }));
vi.mock("~/features/alerts/hooks/use-active-alerts", () => ({
  useActiveAlerts: () => phone.alerts,
}));
vi.mock("~/features/home/components/day-field", () => ({ DayField: () => null }));
vi.mock("~/features/home/components/home-discover-card", () => ({ HomeDiscoverCard: () => null }));
vi.mock("~/features/home/hooks/use-sun-place", () => ({
  useSunPlace: () => ({ latitude: 52, longitude: 5 }),
}));
vi.mock("~/features/measurement-flow/hooks/use-flow-step-info", () => ({
  useFlowStepInfo: () => ({ currentStep: 1, totalSteps: 1 }),
}));
vi.mock("~/features/measurement-flow/stores/use-measurement-flow-store", () => ({
  useMeasurementFlowStore: (select: (s: object) => unknown) => select({}),
}));
vi.mock("~/features/recent-measurements/hooks/use-all-measurements", () => ({
  useMeasurementCounts: () => phone.counts,
}));
vi.mock("~/features/recent-measurements/hooks/use-readings-today", () => ({
  useReadingsToday: () => phone.today,
}));
vi.mock("~/features/recent-measurements/hooks/use-measurement-detail", () => ({
  useMeasurementDetail: () => ({ state: phone.detail, open: vi.fn(), close: vi.fn() }),
}));
vi.mock("~/features/recent-measurements/hooks/use-save-measurement-comment", () => ({
  useSaveMeasurementComment: () => vi.fn(),
}));
vi.mock("~/shared/composition/header-device-chip", () => ({ HeaderDeviceChip: () => null }));
vi.mock("~/shared/composition/reading-row", () => ({ readingName: () => "" }));
vi.mock("~/shared/stores/last-saved-store", () => ({
  useLastSavedStore: () => ({ ids: [], savedAt: null, clear: vi.fn() }),
}));
vi.mock("~/shared/ui/AlertDialog", () => ({
  showAlert: (...args: unknown[]) => phone.alert(...args) as unknown,
}));
vi.mock("~/shared/composition/measurements-modals", () => ({
  MeasurementsModals: (props: { state: object }) => {
    phone.modals(props);
    return null;
  },
}));
vi.mock("~/shared/ui/widgets/openjii-logo", () => ({ OpenJiiLogo: () => null }));
vi.mock("~/shared/i18n", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const GUIDE = "home:recent.guide";
const NONE = { pending: 0, failed: 0, successful: 0 };

beforeEach(() => {
  phone.today = { readings: [], isLoading: false, isError: false, retry: vi.fn() };
  phone.counts = { counts: NONE, unsyncedCount: 0, totalCount: 0, isError: false };
  phone.alerts = [];
  phone.detail = { kind: "none" };
  phone.alert.mockReset();
  phone.dismissTo.mockReset();
});

describe("HomeScreen", () => {
  it.each(["today", "counts"] as const)(
    "shows no number when reading %s failed, and tries again",
    (failed) => {
      phone[failed].isError = true;
      render(<HomeScreen />);

      expect(screen.queryByText("0")).toBeNull();
      expect(screen.queryByText("day.empty")).toBeNull();
      expect(screen.getByText("recentMeasurements:readError.title")).toBeTruthy();
      fireEvent.press(screen.getByText("common:retry"));
      expect(phone.today.retry).toHaveBeenCalledOnce();
    },
  );

  it("links to the guide until there is a first reading on the phone", () => {
    const { rerender } = render(<HomeScreen />);
    expect(screen.getByText(GUIDE)).toBeTruthy();

    phone.counts = { ...phone.counts, totalCount: 1 };
    rerender(<HomeScreen />);
    expect(screen.queryByText(GUIDE)).toBeNull();

    phone.counts = { ...phone.counts, counts: undefined, totalCount: 0 };
    rerender(<HomeScreen />);
    expect(screen.queryByText(GUIDE)).toBeNull();
  });

  it("opens the guide, and says so when the phone cannot", async () => {
    const open = vi.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    vi.spyOn(Linking, "canOpenURL").mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    render(<HomeScreen />);

    fireEvent.press(screen.getByText(GUIDE));
    await vi.waitFor(() =>
      expect(open).toHaveBeenCalledWith("https://docs.openjii.org/docs/introduction/overview"),
    );
    expect(phone.alert).not.toHaveBeenCalled();

    fireEvent.press(screen.getByText(GUIDE));
    await vi.waitFor(() => expect(phone.alert).toHaveBeenCalledOnce());
  });

  it("opens a reading with all that Recent shows for it", () => {
    phone.detail = { kind: "questions" };
    render(<HomeScreen />);

    expect(phone.modals).toHaveBeenLastCalledWith(
      expect.objectContaining({
        state: phone.detail,
        onClose: expect.any(Function) as unknown,
        onSaveComment: expect.any(Function) as unknown,
      }),
    );
  });

  it("goes back to the page a tab already has, instead of opening it again", () => {
    render(<HomeScreen />);

    fireEvent.press(screen.getByText("tabs.measure"));
    fireEvent.press(screen.getByA11yHint("day.recent"));

    expect(phone.dismissTo.mock.calls).toEqual([["/measure"], ["/recent-measurements"]]);
  });

  it("leaves the status bar to the theme while an alert covers it", () => {
    const { rerender } = render(<HomeScreen />);
    expect(screen.getByTestId("status-bar-light")).toBeTruthy();

    phone.alerts = [{ title: "Maintenance" }];
    rerender(<HomeScreen />);
    expect(screen.queryByTestId("status-bar-light")).toBeNull();
  });
});
