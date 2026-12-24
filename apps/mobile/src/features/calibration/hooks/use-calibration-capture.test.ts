import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DeviceCommandExecutor } from "~/features/connection/services/device-command-executor";
import type { Device } from "~/shared/types/device";

import type { CaptureProcedure, IDeviceDriver } from "@repo/iot";

import type { CaptureOutcome } from "./use-calibration-capture";
import { useCalibrationCapture } from "./use-calibration-capture";

const mocks = vi.hoisted(() => ({
  connected: vi.fn<() => Promise<{ id: string }[]>>(),
}));

vi.mock("~/features/connection/services/device-connection-manager/device-queries", () => ({
  getConnectedDevices: () => mocks.connected(),
}));

const DEVICE: Device = { type: "usb", id: "usb-minipar", name: "MiniPAR" };

const PROCEDURE: CaptureProcedure = {
  instruments: [{ role: "dut" }],
  steps: [
    { kind: "operator", prompt: "Cover the sensor" },
    {
      kind: "read",
      series: "dark",
      read: [{ instrument: "dut", command: "get_par", as: "par_raw" }],
    },
  ],
};

let execute = vi.fn();
let driver: IDeviceDriver;

function executorOf(unit: IDeviceDriver): DeviceCommandExecutor {
  return {
    execute: vi.fn(),
    cancel: vi.fn(),
    getIdentity: vi.fn(),
    readSerialOverInfo: vi.fn(),
    onProgress: vi.fn(),
    calibrationDriver: () => Promise.resolve(unit),
    destroy: vi.fn(),
  };
}

function renderCapture(
  executor: DeviceCommandExecutor | undefined,
  procedure: CaptureProcedure = PROCEDURE,
) {
  return renderHook(
    ({ current }: { current: DeviceCommandExecutor | undefined }) =>
      useCalibrationCapture(procedure, DEVICE, current),
    { initialProps: { current: executor } },
  );
}

type Rendered = ReturnType<typeof renderCapture>;

function startCapture(view: Rendered): Promise<CaptureOutcome> {
  let outcome: Promise<CaptureOutcome> = Promise.resolve({ kind: "disconnected", partial: {} });
  act(() => {
    outcome = view.result.current.capture(() => Promise.resolve());
  });
  return outcome;
}

async function promptFor(view: Rendered) {
  await waitFor(() => expect(view.result.current.operator.pending?.kind).toBe("acknowledge"));
  const pending = view.result.current.operator.pending;
  if (pending?.kind !== "acknowledge") throw new Error("No prompt is open");
  return pending;
}

beforeEach(() => {
  execute = vi.fn();
  execute.mockResolvedValue({ success: true, data: 148.2 });
  driver = { initialize: vi.fn(), execute, destroy: vi.fn() };
  mocks.connected.mockReset();
  mocks.connected.mockResolvedValue([DEVICE]);
});

describe("useCalibrationCapture", () => {
  it("reads the sensor through its bound driver once the operator answers, and hands back the payload", async () => {
    const view = renderCapture(executorOf(driver));
    const outcome = startCapture(view);

    const prompt = await promptFor(view);
    expect(prompt.prompt).toBe("Cover the sensor");
    act(() => prompt.resolve(true));

    await expect(outcome).resolves.toEqual({
      kind: "captured",
      payload: { dark: [{ par_raw: 148.2 }] },
      skipped: [],
    });
    expect(execute.mock.calls[0]?.[0]).toBe("get_par");
  });

  it("ends as stopped when the operator stops mid-prompt, with nothing captured", async () => {
    const view = renderCapture(executorOf(driver));
    const outcome = startCapture(view);
    await promptFor(view);

    act(() => view.result.current.stop());

    await expect(outcome).resolves.toEqual({ kind: "stopped", partial: {} });
    expect(execute).not.toHaveBeenCalled();
  });

  it("keeps what it read before a stop, as a check reports it", async () => {
    const twoSteps: CaptureProcedure = {
      ...PROCEDURE,
      steps: [...PROCEDURE.steps, { kind: "operator", prompt: "Move to the light" }],
    };
    const view = renderCapture(executorOf(driver), twoSteps);
    const outcome = startCapture(view);
    const first = await promptFor(view);
    act(() => first.resolve(true));
    await waitFor(() =>
      expect(view.result.current.operator.pending).toMatchObject({ prompt: "Move to the light" }),
    );

    act(() => view.result.current.stop());

    await expect(outcome).resolves.toEqual({
      kind: "stopped",
      partial: { dark: [{ par_raw: 148.2 }] },
    });
  });

  it("ends as stopped when the stop comes while the last reading is taken", async () => {
    const view = renderCapture(executorOf(driver));
    execute.mockImplementation(() => {
      view.result.current.stop();
      return Promise.resolve({ success: true, data: 148.2 });
    });
    const outcome = startCapture(view);
    const prompt = await promptFor(view);
    act(() => prompt.resolve(true));

    await expect(outcome).resolves.toEqual({
      kind: "stopped",
      partial: { dark: [{ par_raw: 148.2 }] },
    });
  });

  it("ends as disconnected when the sensor's connection goes away under the run", async () => {
    const view = renderCapture(executorOf(driver));
    const outcome = startCapture(view);
    await promptFor(view);

    view.rerender({ current: undefined });

    await expect(outcome).resolves.toEqual({ kind: "disconnected", partial: {} });
  });

  it("reads a failed read as a disconnect once the phone no longer lists the sensor", async () => {
    execute.mockResolvedValue({ success: false, error: new Error("No reply") });
    mocks.connected.mockResolvedValue([]);
    const view = renderCapture(executorOf(driver));
    const outcome = startCapture(view);

    const prompt = await promptFor(view);
    act(() => prompt.resolve(true));

    await expect(outcome).resolves.toEqual({ kind: "disconnected", partial: {} });
  });

  it("fails with the reason while the sensor is still connected", async () => {
    execute.mockResolvedValue({ success: false, error: new Error("No reply") });
    const view = renderCapture(executorOf(driver));
    const outcome = startCapture(view);

    const prompt = await promptFor(view);
    act(() => prompt.resolve(true));

    const ended = await outcome;
    expect(ended.kind).toBe("failed");
    expect(ended.kind === "failed" ? ended.message : "").toContain("No reply");
  });

  describe("a light the sensor drove", () => {
    const WITH_LIGHT: CaptureProcedure = {
      instruments: [{ role: "dut" }],
      steps: [
        { kind: "set", instrument: "dut", set: "led_setting", value: 200 },
        { kind: "operator", prompt: "Hold the sensor to the target" },
      ],
      verify: [{ kind: "operator", prompt: "Cover the sensor" }],
    };
    const REFUSED = { success: false, error: new Error("No reply") };

    beforeEach(() => {
      driver = { ...driver, family: "ambit" };
    });

    it("is not named once the zero after the run is confirmed", async () => {
      const view = renderCapture(executorOf(driver), WITH_LIGHT);
      const outcome = startCapture(view);
      const prompt = await promptFor(view);
      act(() => prompt.resolve(true));
      await act(() => outcome);

      expect(execute).toHaveBeenCalledTimes(2);
      expect(view.result.current.mayStillBeOn).toBe(false);
    });

    it("may still be on when a finished run could not set it back to zero", async () => {
      const view = renderCapture(executorOf(driver), WITH_LIGHT);
      const outcome = startCapture(view);
      const prompt = await promptFor(view);
      execute.mockResolvedValue(REFUSED);
      act(() => prompt.resolve(true));

      await expect(act(() => outcome)).resolves.toMatchObject({ kind: "captured" });
      expect(view.result.current.mayStillBeOn).toBe(true);
    });

    it("ends the run as stopped when the stop comes while it is switched off", async () => {
      const view = renderCapture(executorOf(driver), WITH_LIGHT);
      const outcome = startCapture(view);
      const prompt = await promptFor(view);
      execute.mockImplementation(() => {
        view.result.current.stop();
        return Promise.resolve({ success: true });
      });
      act(() => prompt.resolve(true));

      await expect(act(() => outcome)).resolves.toEqual({ kind: "stopped", partial: {} });
    });

    it("may still be on after the sensor's connection went away", async () => {
      const view = renderCapture(executorOf(driver), WITH_LIGHT);
      const outcome = startCapture(view);
      await promptFor(view);
      execute.mockResolvedValue(REFUSED);
      view.rerender({ current: undefined });

      await expect(act(() => outcome)).resolves.toMatchObject({ kind: "disconnected" });
      expect(view.result.current.mayStillBeOn).toBe(true);
    });

    it("is set back to zero again after the check, and no longer named once that lands", async () => {
      const view = renderCapture(executorOf(driver), WITH_LIGHT);
      const outcome = startCapture(view);
      const prompt = await promptFor(view);
      execute.mockResolvedValueOnce(REFUSED);
      act(() => prompt.resolve(true));
      await act(() => outcome);
      const zero: unknown = execute.mock.lastCall?.[0];
      execute.mockClear();

      let check: Promise<CaptureOutcome> | undefined;
      act(() => {
        check = view.result.current.verify();
      });
      const cover = await promptFor(view);
      act(() => cover.resolve(true));
      await act(async () => {
        await check;
      });

      expect(execute.mock.calls.map(([command]) => command)).toEqual([zero]);
      expect(view.result.current.mayStillBeOn).toBe(false);
    });

    it("is told to whoever leaves mid-run, and not again after that", async () => {
      const view = renderCapture(executorOf(driver), WITH_LIGHT);
      void startCapture(view);
      await promptFor(view);
      execute.mockResolvedValue(REFUSED);

      await expect(act(() => view.result.current.leave())).resolves.toBe(true);
      await expect(act(() => view.result.current.leave())).resolves.toBe(false);
    });
  });

  it("starts nothing without a connection to the sensor", async () => {
    const view = renderCapture(undefined);

    await expect(startCapture(view)).resolves.toEqual({ kind: "disconnected", partial: {} });
    expect(view.result.current.operator.pending).toBeNull();
  });
});
