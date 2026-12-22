import { act, fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";
import { deferred } from "~/shared/testing/deferred";

import { CommandNode } from "./command-node";

const { executeCommand, toastError } = vi.hoisted(() => ({
  executeCommand: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("~/features/connection/hooks/use-device-connection", () => ({
  useConnectedDevice: () => ({ data: { id: "a", name: "A", type: "usb" } }),
}));
vi.mock("~/features/connection/hooks/use-scan-manager", () => ({
  useScanner: () => ({ executeCommand }),
}));
vi.mock("sonner-native", () => ({ toast: { error: toastError } }));
vi.mock("~/shared/i18n", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const RUN = "measurementFlow:commandNode.run";

function run() {
  const reply = deferred<string>();
  executeCommand.mockReturnValue(reply.promise);
  const { unmount } = render(
    <CommandNode content={{ format: "string", content: "battery" }} nodeId="cmd" />,
  );
  fireEvent.press(screen.getByText(RUN));
  unmount();
  return reply;
}

beforeEach(() => {
  vi.clearAllMocks();
  useMeasurementFlowStore.setState({
    workbookRunId: "run-1",
    currentFlowStep: 1,
    scanResult: undefined,
    scanResults: undefined,
    producerCellId: undefined,
  });
});

describe("CommandNode", () => {
  it("keeps the reply of a command while the flow is paused", async () => {
    const reply = run();
    await act(async () => {
      reply.resolve("93%");
      await reply.promise;
    });
    expect(useMeasurementFlowStore.getState()).toMatchObject({
      scanResult: "93%",
      producerCellId: "cmd",
    });
  });

  it.each([{ workbookRunId: "run-2" }, { currentFlowStep: 2 }])(
    "drops a reply that comes after the flow moved to %o",
    async (moved) => {
      const reply = run();
      useMeasurementFlowStore.setState(moved);
      await act(async () => {
        reply.resolve("93%");
        await reply.promise;
      });
      expect(useMeasurementFlowStore.getState().scanResult).toBeUndefined();
    },
  );

  it("says nothing about a failure of a flow that is gone", async () => {
    const reply = run();
    useMeasurementFlowStore.setState({ workbookRunId: undefined });
    await act(async () => {
      reply.reject(new Error("Measurement cancelled"));
      await reply.promise.catch(() => undefined);
    });
    expect(toastError).not.toHaveBeenCalled();
  });
});
