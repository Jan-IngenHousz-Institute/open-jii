import { render, screen } from "@testing-library/react-native";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import TabLayout from "~/app/(tabs)/_layout";

const state = vi.hoisted(() => ({ isDevelopment: false, unsyncedCount: 0 }));

// Like the real tab bar: a badge with text is drawn, whatever its `hidden` says.
vi.mock("expo-router/native-tabs", async () => {
  const { Text, View } = await import("react-native");
  const Trigger = ({
    accessibilityLabel,
    children,
  }: React.PropsWithChildren<{ accessibilityLabel?: string }>) => (
    <View accessibilityLabel={accessibilityLabel}>{children}</View>
  );
  const Badge = ({ children }: React.PropsWithChildren) =>
    children ? <Text testID="badge">{children}</Text> : null;
  const Label = ({ children }: React.PropsWithChildren) => <Text testID="label">{children}</Text>;
  const NativeTabs = ({ children }: React.PropsWithChildren) => <View>{children}</View>;
  return {
    NativeTabs: Object.assign(NativeTabs, {
      Trigger: Object.assign(Trigger, { Badge, Label, Icon: () => null }),
    }),
  };
});
vi.mock("~/features/connection/components/device-sheet", () => ({ DeviceSheet: () => null }));
vi.mock("~/features/connection/hooks/use-auto-reconnect", () => ({ useAutoReconnect: vi.fn() }));
vi.mock("~/features/recent-measurements/hooks/use-all-measurements", () => ({
  useMeasurementCounts: () => ({ unsyncedCount: state.unsyncedCount }),
}));
vi.mock("~/features/recent-measurements/hooks/use-prune-expired-measurements", () => ({
  usePruneExpiredMeasurements: vi.fn(),
}));
vi.mock("~/features/release-notes/components/whats-new-sheet", () => ({
  WhatsNewSheet: () => null,
}));
vi.mock("~/shared/device/use-is-development", () => ({
  useIsDevelopment: () => state.isDevelopment,
}));
vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, options?: { count: number }) => (options ? `${key}:${options.count}` : key),
  }),
}));

const texts = (testID: string) =>
  screen.queryAllByTestId(testID).map((node) => (node.props as { children: string }).children);

describe("tab bar", () => {
  beforeEach(() => Object.assign(state, { isDevelopment: false, unsyncedCount: 0 }));

  it("has the four tabs in order", () => {
    render(<TabLayout />);

    expect(texts("label")).toEqual(["tabs.home", "tabs.measure", "tabs.recent", "tabs.profile"]);
  });

  it("shows no badge in production with everything uploaded", () => {
    render(<TabLayout />);

    expect(texts("badge")).toEqual([]);
  });

  it("marks a development environment on Profile", () => {
    state.isDevelopment = true;
    render(<TabLayout />);

    expect(texts("badge")).toEqual(["DEV"]);
  });

  it("counts the readings that are not uploaded, also for a screen reader", () => {
    state.unsyncedCount = 3;
    render(<TabLayout />);

    expect(texts("badge")).toEqual(["3"]);
    expect(screen.getByLabelText("tabs.recentUnsyncedA11y:3")).toBeTruthy();
  });
});
