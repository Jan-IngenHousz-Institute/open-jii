import { fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { Text, View } from "react-native";
import { expect, it, vi } from "vitest";
import type {
  MeasurementFilter,
  MeasurementItem,
} from "~/features/recent-measurements/hooks/use-all-measurements";

import { RecentMeasurementsScreen } from "./recent-measurements-screen";

vi.mock("expo-router", () => ({
  useNavigation: () => ({ setOptions: vi.fn() }),
  useIsFocused: () => true,
}));
vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({ i18n: { language: "en-US" }, t: (key: string) => key }),
}));
vi.mock("~/shared/db/measurements-storage", () => ({ getMeasurement: vi.fn() }));
vi.mock("~/features/recent-measurements/hooks/use-all-measurements", () => ({
  useMeasurementCounts: () => ({ syncedCount: 2, unsyncedCount: 0 }),
}));
vi.mock("~/features/recent-measurements/hooks/use-recent-measurements-actions", () => ({
  useRecentMeasurementsActions: (filter: MeasurementFilter) => ({
    measurements: filter === "unsynced" ? [] : measurements,
  }),
}));
vi.mock("~/features/recent-measurements/components/measurements-header-actions", () => ({
  MeasurementsHeaderActions: () => null,
}));
vi.mock("~/features/recent-measurements/components/measurements-modals", () => ({
  MeasurementsModals: () => null,
}));
vi.mock("~/features/recent-measurements/components/swipeable-row", () => ({
  SwipeableRow: ({ children }: React.PropsWithChildren) => children,
}));
vi.mock("~/features/recent-measurements/components/measurements-row", () => ({
  MeasurementsRow: ({ item }: { item: MeasurementItem }) => <Text>{item.id}</Text>,
}));

// FlashList depends on native layout. Render its rows eagerly and keep the same list instance.
vi.mock("@shopify/flash-list", () => ({
  FlashList: <T,>({
    data,
    renderItem,
    keyExtractor,
  }: {
    data: T[];
    renderItem: (row: { item: T }) => React.ReactNode;
    keyExtractor: (item: T) => string;
  }) => (
    <View testID="measurements">
      {data.map((item) => (
        <React.Fragment key={keyExtractor(item)}>{renderItem({ item })}</React.Fragment>
      ))}
    </View>
  ),
}));

const measurements: MeasurementItem[] = ["first", "second"].map((id) => ({
  key: id,
  id,
  workbookRunId: "run",
  dayKey: "2026-05-18",
  timestamp: "2026-05-18T08:00:00Z",
  experimentName: "Photosynthesis",
  protocolName: "Test",
  status: "successful",
  questions: [],
  hasComment: false,
  failureReason: null,
}));

it("keeps a run open on the same tab and collapses it when the filter changes without remounting the list", async () => {
  render(<RecentMeasurementsScreen />);
  const list = await screen.findByTestId("measurements");
  fireEvent.press(screen.getByText("Photosynthesis"));
  fireEvent.press(screen.getByText("recentMeasurements:filters.all"));
  expect(screen.getByText("first")).toBeTruthy();

  fireEvent.press(screen.getByText("recentMeasurements:filters.synced"));
  expect(screen.getByText("Photosynthesis")).toBeTruthy();
  expect(screen.queryByText("first")).toBeNull();
  fireEvent.press(screen.getByText("Photosynthesis"));
  expect(screen.getByText("second")).toBeTruthy();

  fireEvent.press(screen.getByText("recentMeasurements:filters.unsynced"));
  expect(screen.queryByText("Photosynthesis")).toBeNull();
  fireEvent.press(screen.getByText("recentMeasurements:filters.all"));
  expect(screen.getByText("Photosynthesis")).toBeTruthy();
  expect(screen.queryByText("second")).toBeNull();
  expect(screen.getByTestId("measurements")).toBe(list);
});
