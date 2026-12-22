import { fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ExperimentStartAction } from "./experiment-start-action";

const state = vi.hoisted(() => ({
  flow: {
    isLoading: false,
    isPaused: false,
    error: undefined as Error | undefined,
    isReady: true,
    load: () => undefined,
  },
  requiresDevice: false,
  connectedDevice: undefined as object | undefined,
  startFlow: vi.fn<(args: unknown) => void>(),
  openDevices: vi.fn<() => void>(),
}));

vi.mock("~/features/connection/hooks/use-device-connection", () => ({
  useConnectedDevice: () => ({ data: state.connectedDevice }),
}));
vi.mock("~/features/connection/stores/use-device-sheet-store", () => ({
  useDeviceSheetStore: { getState: () => ({ open: state.openDevices }) },
}));
vi.mock("~/features/measurement-flow/hooks/use-experiments-flow-meta", () => ({
  useExperimentsFlowMeta: () => ({
    meta: { "exp-1": { requiresDevice: state.requiresDevice } },
    offline: {},
  }),
}));
vi.mock("~/features/measurement-flow/hooks/use-load-experiment-flow", () => ({
  useLoadExperimentFlow: () => state.flow,
}));
vi.mock("~/features/measurement-flow/hooks/use-start-flow", () => ({
  useStartFlow: () => state.startFlow,
}));
vi.mock("~/shared/ui/hooks/use-theme-colors", () => ({ useThemeColors: () => ({}) }));
vi.mock("~/shared/i18n", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const EXPERIMENT = {
  id: "exp-1",
  name: "Canopy Phi2 Sweep",
  workbookId: "wb-1",
  workbookVersionId: "wv-1",
};
const START = "experiments:detail.startMeasuring";

function startIsDisabled(): boolean {
  const button = screen.getByRole("button", { name: START });
  return (button.props.accessibilityState as { disabled: boolean }).disabled;
}

beforeEach(() => {
  state.flow = {
    isLoading: false,
    isPaused: false,
    error: undefined,
    isReady: true,
    load: () => undefined,
  };
  state.requiresDevice = false;
  state.connectedDevice = undefined;
  state.startFlow.mockClear();
  state.openDevices.mockClear();
});

describe("ExperimentStartAction", () => {
  it("hands this experiment and its flow over", () => {
    render(<ExperimentStartAction experiment={EXPERIMENT} />);

    fireEvent.press(screen.getByText(START));

    expect(state.startFlow).toHaveBeenCalledExactlyOnceWith({
      experimentId: "exp-1",
      experimentLabel: "Canopy Phi2 Sweep",
      load: state.flow.load,
    });
  });

  it("says that a connection is needed first when the workbook is not on the phone", () => {
    state.flow = { ...state.flow, isReady: false, isPaused: true };

    render(<ExperimentStartAction experiment={EXPERIMENT} />);

    expect(screen.getByText("experiments:detail.needsConnection")).toBeTruthy();
    expect(startIsDisabled()).toBe(true);
  });

  it.each([
    [403, "experiments:detail.workbookNotShared"],
    [404, "measurementFlow:flowStates.error"],
    [500, "measurementFlow:flowStates.error"],
  ])("explains a refused or failed workbook read (%i)", (status, words) => {
    state.flow = {
      ...state.flow,
      isReady: false,
      error: Object.assign(new Error("x"), { status }),
    };

    render(<ExperimentStartAction experiment={EXPERIMENT} />);

    expect(screen.getByText(words)).toBeTruthy();
    expect(startIsDisabled()).toBe(true);
  });

  it("says that there is no workbook yet", () => {
    state.flow = { ...state.flow, isReady: false };

    render(
      <ExperimentStartAction
        experiment={{ ...EXPERIMENT, workbookId: null, workbookVersionId: null }}
      />,
    );

    expect(screen.getByText("experiments:detail.noWorkbook")).toBeTruthy();
    expect(startIsDisabled()).toBe(true);
  });

  it("offers to connect a device, and can still start without one", () => {
    state.requiresDevice = true;

    render(<ExperimentStartAction experiment={EXPERIMENT} />);
    fireEvent.press(screen.getByText("measurementFlow:experimentSelection.deviceBannerAction"));

    expect(state.openDevices).toHaveBeenCalledOnce();
    expect(startIsDisabled()).toBe(false);
  });

  it("does not ask for a device that is already connected", () => {
    state.requiresDevice = true;
    state.connectedDevice = { id: "d1" };

    render(<ExperimentStartAction experiment={EXPERIMENT} />);

    expect(screen.queryByText("measurementFlow:experimentSelection.deviceBannerTitle")).toBeNull();
  });
});
