import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";

import { useRequireActiveFlow } from "./use-require-active-flow";

const mocks = vi.hoisted(() => ({
  router: { dismissTo: vi.fn() },
  hydrated: true,
  finishHydration: vi.fn<() => void>(),
}));
vi.mock("expo-router", () => ({ useRouter: () => mocks.router }));
vi.mock("~/features/measurement-flow/stores/flow-rehydration-guard", () => ({
  flowStoresHydrated: () => mocks.hydrated,
  onFlowStoresHydration: (onChange: () => void) => {
    mocks.finishHydration.mockImplementation(onChange);
    return () => undefined;
  },
}));

beforeEach(() => {
  mocks.router.dismissTo.mockReset();
  mocks.hydrated = true;
  useMeasurementFlowStore.setState({ experimentId: undefined });
});

describe("useRequireActiveFlow", () => {
  it("sends an opened flow screen without a flow to Measure", () => {
    renderHook(() => useRequireActiveFlow());

    expect(mocks.router.dismissTo).toHaveBeenCalledExactlyOnceWith("/measure");
  });

  it("stays when a paused flow loads after the screen", () => {
    mocks.hydrated = false;
    renderHook(() => useRequireActiveFlow());
    expect(mocks.router.dismissTo).not.toHaveBeenCalled();

    useMeasurementFlowStore.setState({ experimentId: "exp-1" });
    mocks.hydrated = true;
    act(() => mocks.finishHydration());

    expect(mocks.router.dismissTo).not.toHaveBeenCalled();
  });

  it("leaves the way out to finish and discard once a flow was open", () => {
    useMeasurementFlowStore.setState({ experimentId: "exp-1" });
    const { rerender } = renderHook(() => useRequireActiveFlow());

    act(() => useMeasurementFlowStore.setState({ experimentId: undefined }));
    rerender();

    expect(mocks.router.dismissTo).not.toHaveBeenCalled();
  });
});
