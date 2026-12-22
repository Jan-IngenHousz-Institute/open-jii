import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";

import { useFinishFlow } from "./use-finish-flow";

const router = vi.hoisted(() => ({ dismissTo: vi.fn() }));
vi.mock("expo-router", () => ({ useRouter: () => router }));

it("clears the flow and closes it over the tabs, on Recent", () => {
  useMeasurementFlowStore.setState({ experimentId: "exp-1" });
  const { result } = renderHook(() => useFinishFlow());

  result.current();

  expect(useMeasurementFlowStore.getState().experimentId).toBeUndefined();
  expect(router.dismissTo).toHaveBeenCalledExactlyOnceWith("/recent-measurements");
});
