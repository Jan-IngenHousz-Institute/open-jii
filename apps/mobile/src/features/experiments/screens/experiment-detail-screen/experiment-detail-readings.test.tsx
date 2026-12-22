import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ExperimentDetailScreen } from "./experiment-detail-screen";

const read = vi.hoisted(() => vi.fn<() => Promise<unknown[]>>());

vi.mock("expo-router", () => ({
  router: { push: vi.fn() },
  useIsFocused: () => true,
  useLocalSearchParams: () => ({ id: "exp-1" }),
  useNavigation: () => ({ setOptions: vi.fn() }),
}));
vi.mock("@shopify/flash-list", () => ({
  FlashList: (props: {
    ListEmptyComponent: React.ReactNode;
    ListFooterComponent: React.ReactNode;
  }) =>
    [props.ListEmptyComponent, props.ListFooterComponent].map((part, i) => (
      <React.Fragment key={i}>{part}</React.Fragment>
    )),
}));
vi.mock("~/shared/db/measurements-storage", () => ({ getMeasurementsList: read }));
vi.mock("~/features/experiments/hooks/use-experiment-access", () => ({
  useExperimentAccess: () => ({
    experiment: { id: "exp-1", name: "Barley", status: "active", createdAt: "2026-01-01" },
    membershipStatus: "none",
  }),
}));
vi.mock("~/features/experiments/hooks/use-listed-experiment", () => ({
  useListedExperiment: () => undefined,
}));
vi.mock("~/features/experiments/components/experiment-open-on-web-button", () => ({
  ExperimentOpenOnWebButton: () => null,
}));
vi.mock("~/features/experiments/components/experiment-start-action", () => ({
  ExperimentStartAction: () => null,
}));
vi.mock("~/features/experiments/components/experiment-join-cta", () => ({
  ExperimentJoinCta: () => null,
}));
vi.mock("~/features/recent-measurements/components/barley-edge", () => ({
  BarleyEdge: () => null,
}));
vi.mock("~/features/recent-measurements/components/measurement-item", () => ({
  MeasurementItem: () => null,
}));
vi.mock("~/features/recent-measurements/components/measurements-modals", () => ({
  MeasurementsModals: () => null,
}));
vi.mock("~/features/recent-measurements/hooks/use-save-measurement-comment", () => ({
  useSaveMeasurementComment: () => vi.fn(),
}));
vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en-US" } }),
}));

const TAB = "experiments:detail.tabs.readings";
const ERROR = "recentMeasurements:readError.title";
const pass = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 100)));

function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ExperimentDetailScreen />
    </QueryClientProvider>,
  );
  return pass();
}

beforeEach(() => {
  read.mockReset().mockRejectedValue(new Error("disk"));
});

describe("the readings of someone who is not in the experiment, when they cannot be read", () => {
  it("opens the error and leaves it there, without reading again", async () => {
    await open();
    expect(read).toHaveBeenCalledOnce();

    fireEvent.press(screen.getByText(TAB));
    await pass();

    expect(screen.getByText(ERROR)).toBeTruthy();
    expect(screen.getByText(TAB)).toBeTruthy();
    expect(read).toHaveBeenCalledOnce();
  });

  it("stays while it tries again, and goes once the phone knows that there are none", async () => {
    await open();
    fireEvent.press(screen.getByText(TAB));

    let answer = (_rows: unknown[]) => undefined as void;
    read.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    fireEvent.press(screen.getByLabelText("common:retry"));
    await pass();
    expect(read).toHaveBeenCalledTimes(2);
    expect(screen.getByText(ERROR)).toBeTruthy();
    expect(screen.getByLabelText("common:retry").props.accessibilityState).toMatchObject({
      busy: true,
    });

    answer([]);
    await pass();
    expect(screen.queryByText(TAB)).toBeNull();
    expect(screen.queryByText(ERROR)).toBeNull();
  });
});
