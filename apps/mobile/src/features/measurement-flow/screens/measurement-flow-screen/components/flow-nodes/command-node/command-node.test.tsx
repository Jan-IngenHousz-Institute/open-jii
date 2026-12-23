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

  describe("a second run", () => {
    const CONTINUE = "measurementFlow:commandNode.continue";
    const renderAfterFirstRun = async () => {
      executeCommand.mockResolvedValueOnce("93%");
      render(<CommandNode content={{ format: "string", content: "battery" }} nodeId="cmd" />);
      fireEvent.press(screen.getByText(RUN));
      await screen.findByText(CONTINUE);
      const reply = deferred<string>();
      executeCommand.mockReturnValueOnce(reply.promise);
      fireEvent.press(screen.getByText(RUN));
      return reply;
    };

    it("offers Continue only for its own reply", async () => {
      const reply = await renderAfterFirstRun();
      expect(screen.queryByText(CONTINUE)).toBeNull();
      expect(screen.queryByText("93%")).toBeNull();

      await act(async () => {
        reply.resolve("91%");
        await reply.promise;
      });
      expect(screen.getByText("91%")).toBeTruthy();
      expect(screen.getByText(CONTINUE)).toBeTruthy();
    });

    it("does not go on with the old reply when both buttons are tapped at once", async () => {
      const nextStep = vi.fn();
      useMeasurementFlowStore.setState({ nextStep });
      executeCommand.mockResolvedValueOnce("93%");
      render(<CommandNode content={{ format: "string", content: "battery" }} nodeId="cmd" />);
      fireEvent.press(screen.getByText(RUN));
      const goOn = await screen.findByText(CONTINUE);
      executeCommand.mockReturnValueOnce(deferred<string>().promise);
      act(() => {
        fireEvent.press(screen.getByText(RUN));
        fireEvent.press(goOn);
      });
      expect(executeCommand).toHaveBeenCalledTimes(2);
      expect(nextStep).not.toHaveBeenCalled();
    });

    it("goes on with its own reply", async () => {
      const nextStep = vi.fn();
      useMeasurementFlowStore.setState({ nextStep });
      executeCommand.mockResolvedValueOnce("93%");
      render(<CommandNode content={{ format: "string", content: "battery" }} nodeId="cmd" />);
      fireEvent.press(screen.getByText(RUN));
      fireEvent.press(await screen.findByText(CONTINUE));
      expect(nextStep).toHaveBeenCalledOnce();
    });

    it("has to be repeated when it fails", async () => {
      const reply = await renderAfterFirstRun();
      await act(async () => {
        reply.reject(new Error("timeout"));
        await reply.promise.catch(() => undefined);
      });
      expect(screen.queryByText(CONTINUE)).toBeNull();
      expect(screen.getByText(RUN)).toBeTruthy();
    });
  });

  it("runs once for two quick taps", () => {
    executeCommand.mockReturnValue(deferred<string>().promise);
    render(<CommandNode content={{ format: "string", content: "battery" }} nodeId="cmd" />);
    const button = screen.getByText(RUN);
    act(() => {
      fireEvent.press(button);
      fireEvent.press(button);
    });
    expect(executeCommand).toHaveBeenCalledOnce();
  });
});
