import { fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { View } from "react-native";
import type { Mock } from "vitest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ExperimentList } from "./experiment-list";

interface PickerState {
  options: { value: string; label: string }[];
  rows: { id: string }[] | undefined;
  isLoading: boolean;
  isPaused: boolean;
  error: unknown;
  offline: Record<string, string>;
  push: Mock<(href: unknown) => void>;
}

const state = vi.hoisted<PickerState>(() => ({
  options: [{ value: "exp-1", label: "Canopy Phi2 Sweep" }],
  rows: [{ id: "exp-1" }],
  isLoading: false,
  isPaused: false,
  error: undefined,
  offline: {},
  push: vi.fn<(href: unknown) => void>(),
}));

vi.mock("expo-router", () => ({
  router: { push: (href: unknown) => state.push(href) },
  useScrollToTop: () => undefined,
}));
vi.mock("~/features/experiments/hooks/use-experiments", () => ({
  useExperiments: () => ({
    experiments: state.options,
    rows: state.rows,
    isLoading: state.isLoading,
    isPaused: state.isPaused,
    error: state.error,
    refetch: vi.fn(),
    isRefetching: false,
  }),
}));
vi.mock("~/features/experiments/hooks/use-recent-experiment-activity", () => ({
  useRecentExperimentActivity: () => ({}),
}));
vi.mock("~/features/measurement-flow/hooks/use-experiments-flow-meta", () => ({
  useExperimentsFlowMeta: () => ({ meta: {}, offline: state.offline }),
}));
vi.mock("~/shared/ui/hooks/use-theme-colors", () => ({
  useThemeColors: () => ({ primary: "#005e5e", mutedForeground: "#777777", foreground: "#121212" }),
}));
vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({
    t: (key: string) =>
      ({
        "measurementFlow:picker.emptyTitle": "You're not in any experiment yet",
        "measurementFlow:offlineIndicator.ready": "Offline ready",
        "measurementFlow:offlineIndicator.missing": "Needs a connection first",
        "measurementFlow:offlineIndicator.noWorkbook": "Nothing to measure yet",
      })[key] ?? key,
  }),
}));

const EMPTY_PROMPT = "You're not in any experiment yet";

beforeEach(() => {
  state.options = [{ value: "exp-1", label: "Canopy Phi2 Sweep" }];
  state.rows = [{ id: "exp-1" }];
  state.isLoading = false;
  state.isPaused = false;
  state.error = undefined;
  state.offline = { "exp-1": "ready" };
  state.push.mockClear();
});

describe("ExperimentList empty prompt", () => {
  function emptyResponse() {
    state.options = [];
    state.rows = [];
  }

  it("prompts only once a response actually came back empty", () => {
    emptyResponse();

    render(<ExperimentList />);

    expect(screen.getByText(EMPTY_PROMPT)).toBeTruthy();
  });

  it("says nothing while the first fetch is still running", () => {
    emptyResponse();
    state.rows = undefined;
    state.isLoading = true;

    render(<ExperimentList />);

    expect(screen.queryByText(EMPTY_PROMPT)).toBeNull();
  });

  it("says nothing on a cold offline load, where the list is unknown, not empty", () => {
    emptyResponse();
    state.rows = undefined;
    state.isPaused = true;

    render(<ExperimentList />);

    expect(screen.queryByText(EMPTY_PROMPT)).toBeNull();
  });

  it("says nothing when the read failed", () => {
    emptyResponse();
    state.error = new Error("boom");

    render(<ExperimentList />);

    expect(screen.queryByText(EMPTY_PROMPT)).toBeNull();
  });

  it("says nothing when it is the local filter that emptied the list", () => {
    render(<ExperimentList />);

    fireEvent.changeText(
      screen.getByPlaceholderText("experimentSelection.searchPlaceholder"),
      "zz",
    );

    expect(screen.queryByText(EMPTY_PROMPT)).toBeNull();
  });

  it("says nothing for someone who is in an experiment", () => {
    render(<ExperimentList />);

    expect(screen.queryByText(EMPTY_PROMPT)).toBeNull();
  });
});

describe("ExperimentList rows", () => {
  it("opens the page of the experiment, and starts nothing by itself", () => {
    render(<ExperimentList />);

    fireEvent.press(screen.getByText("Canopy Phi2 Sweep"));

    expect(state.push).toHaveBeenCalledExactlyOnceWith({
      pathname: "/discover/[id]",
      params: { id: "exp-1" },
    });
  });

  it.each([
    ["ready", "Offline ready"],
    ["missing", "Needs a connection first"],
  ])("says in words when a workbook is %s", (offline, words) => {
    state.offline = { "exp-1": offline };

    render(<ExperimentList />);

    expect(screen.getByText(words)).toBeTruthy();
  });

  it("promises nothing while it does not know yet", () => {
    state.offline = { "exp-1": "unknown" };

    render(<ExperimentList />);

    expect(screen.queryByText("Offline ready")).toBeNull();
    expect(screen.queryByText("Needs a connection first")).toBeNull();
  });

  it("says when there is nothing to measure yet", () => {
    state.offline = {};

    render(<ExperimentList />);

    expect(screen.getByText("Nothing to measure yet")).toBeTruthy();
  });

  it("shows what is passed on top, also when the list is empty", () => {
    state.options = [];
    state.rows = [];

    render(<ExperimentList header={<View testID="join" />} />);

    expect(screen.getByTestId("join")).toBeTruthy();
  });
});
