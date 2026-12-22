// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { connectionKeys } from "~/features/connection/services/connection-keys";
import { useScannerCommandExecutorStore } from "~/features/connection/stores/use-scanner-command-executor-store";
import type { DeviceExecutorEntry } from "~/features/connection/stores/use-scanner-command-executor-store";
import { deferred } from "~/shared/testing/deferred";
import type { Device } from "~/shared/types/device";

import { resolveInlineCommand } from "@repo/api/transforms/command-payload";

import { useMultiScanner } from "./use-multi-scanner";

vi.mock("~/features/connection/services/device-connection-manager/device-connection", () => ({
  createDeviceCommandExecutor: vi.fn(),
}));

const DEVICE_A: Device = { id: "usb-a", type: "usb", name: "MultispeQ #1" };
const DEVICE_B: Device = { id: "usb-b", type: "usb", name: "MultispeQ #2" };
const PROTOCOL = { family: "multispeq", code: [{ environmental: [["light_intensity"]] }] };

interface Round {
  successes: { device: Device; result: object }[];
  failures: { device: Device; error: Error }[];
}

function entry(device: Device, patch: Partial<DeviceExecutorEntry> = {}): DeviceExecutorEntry {
  return {
    device,
    executor: {
      execute: vi.fn(),
      cancel: vi.fn().mockResolvedValue(undefined),
      getIdentity: vi.fn().mockResolvedValue({ family: "multispeq", raw: {} }),
      readSerialOverInfo: vi.fn().mockResolvedValue(undefined),
      onProgress: vi.fn(() => () => undefined),
      calibrationDriver: vi.fn(),
      destroy: vi.fn().mockResolvedValue(undefined),
    },
    identity: undefined,
    isExecuting: false,
    isCancelled: false,
    error: undefined,
    commandResponse: undefined,
    progress: undefined,
    scanStartedAt: undefined,
    ...patch,
  };
}

function setEntries(entries: DeviceExecutorEntry[]) {
  useScannerCommandExecutorStore.setState({
    executors: new Map(entries.map((e) => [e.device.id, e])),
  });
}

// Pristine store snapshot: tests override actions (executeCommandOn, reset,
// cancelAll) via setState, so each test must start from the real implementation
// rather than whatever the previous test left behind.
const initialStoreState = useScannerCommandExecutorStore.getState();

describe("useMultiScanner", () => {
  let client: QueryClient;
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

  beforeEach(() => {
    client = new QueryClient();
    useScannerCommandExecutorStore.setState({ ...initialStoreState, executors: new Map() }, true);
  });

  it("maps executor entries to per-device scan statuses", () => {
    const identity = { family: "multispeq" as const, name: "Plot probe", raw: {} };
    setEntries([
      entry(DEVICE_A, { isExecuting: true, identity }),
      entry(DEVICE_B, { error: new Error("boom") }),
      entry({ id: "usb-c", type: "usb", name: "MultispeQ #3" }, { commandResponse: { ok: 1 } }),
      entry({ id: "usb-d", type: "usb", name: "MultispeQ #4" }),
    ]);

    const { result } = renderHook(() => useMultiScanner(), { wrapper });

    expect(result.current.deviceStates.map((s) => s.status)).toEqual([
      "scanning",
      "error",
      "done",
      "idle",
    ]);
    expect(result.current.deviceStates[0]?.identity).toBe(identity);
  });

  it("partitions per-device outcomes and patches each device's battery cache", async () => {
    setEntries([entry(DEVICE_A), entry(DEVICE_B)]);
    const executeCommandOn = vi
      .fn()
      .mockResolvedValueOnce({ device_id: "mock-a", device_battery: 81 })
      .mockRejectedValueOnce(new Error("Mock device failure (simulated)"));
    useScannerCommandExecutorStore.setState({ executeCommandOn });

    const { result } = renderHook(() => useMultiScanner(), { wrapper });

    let round: Round | undefined;
    await act(async () => {
      round = await result.current.executeScanAll(PROTOCOL, [DEVICE_A, DEVICE_B]);
    });

    expect(round?.successes).toEqual([
      { device: DEVICE_A, result: { device_id: "mock-a", device_battery: 81 } },
    ]);
    expect(round?.failures.map((f) => f.error.message)).toEqual([
      "Mock device failure (simulated)",
    ]);
    expect(client.getQueryData(connectionKeys.battery(DEVICE_A.id))).toBe(81);
    expect(client.getQueryData(connectionKeys.battery(DEVICE_B.id))).toBeUndefined();
  });

  it("shows a preflight failure while the matching device is still scanning", async () => {
    const a = entry(DEVICE_A);
    const b = entry(DEVICE_B, {
      identity: { family: "ambit", raw: {} },
      commandResponse: { old: true },
    });
    const command = deferred<object>();
    vi.mocked(a.executor.execute).mockReturnValue(command.promise);
    setEntries([a, b]);
    const { result } = renderHook(() => useMultiScanner(), { wrapper });
    let pending: Promise<Round>;
    act(() => {
      pending = result.current.executeScanAll(PROTOCOL, [DEVICE_A, DEVICE_B]);
    });
    await waitFor(() =>
      expect(result.current.deviceStates.map((s) => s.status)).toEqual(["scanning", "error"]),
    );
    expect(b.executor.execute).not.toHaveBeenCalled();
    await act(async () => {
      command.resolve({ ok: 1 });
      const round = await pending;
      expect(round.successes.map((s) => s.device.id)).toEqual([DEVICE_A.id]);
      expect(round.failures.map((s) => s.device.id)).toEqual([DEVICE_B.id]);
    });
    expect(result.current.deviceStates.map((s) => s.status)).toEqual(["done", "error"]);
    expect(result.current.deviceStates[1].error).toBeInstanceOf(Error);
  });

  it.each(["cancel", "cancel and reset", "reset"])(
    "stops a pending identification on %s",
    async (action) => {
      const a = entry(DEVICE_A);
      const identity = deferred<{ family: "multispeq"; raw: Record<string, unknown> }>();
      vi.mocked(a.executor.getIdentity).mockReturnValue(identity.promise);
      setEntries([a]);
      const { result } = renderHook(() => useMultiScanner(), { wrapper });
      let pending: Promise<Round>;
      act(() => {
        pending = result.current.executeScanAll(PROTOCOL, [DEVICE_A]);
      });
      await waitFor(() => expect(a.executor.getIdentity).toHaveBeenCalled());
      await act(async () => {
        const cancelled = action.startsWith("cancel") ? result.current.cancelAll() : undefined;
        if (action.endsWith("reset")) result.current.reset();
        identity.resolve({ family: "multispeq", raw: {} });
        await cancelled;
        const round = await pending;
        expect(round.successes).toEqual([]);
        expect(round.failures[0].error.message).toBe("Measurement cancelled");
      });
      expect(a.executor.execute).not.toHaveBeenCalled();
      expect(result.current.lastRound).toBeUndefined();
      expect(result.current.deviceStates[0].status).toBe("idle");
    },
  );

  it("invalidates even a scan cancelled before the mutation starts", async () => {
    const a = entry(DEVICE_A);
    setEntries([a]);
    const { result } = renderHook(() => useMultiScanner(), { wrapper });
    await act(async () => {
      const pending = result.current.executeScanAll(PROTOCOL, [DEVICE_A]);
      result.current.reset();
      expect((await pending).successes).toEqual([]);
    });
    expect(a.executor.getIdentity).not.toHaveBeenCalled();
    expect(a.executor.execute).not.toHaveBeenCalled();
  });

  it("ignores old results and battery updates after a retry on the same connection", async () => {
    const a = entry(DEVICE_A);
    const b = entry(DEVICE_B);
    const late = deferred<object>();
    vi.mocked(a.executor.execute)
      .mockResolvedValueOnce({ device_battery: 10 })
      .mockResolvedValueOnce({ device_battery: 80 });
    vi.mocked(b.executor.execute)
      .mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce({ device_battery: 90 });
    setEntries([a, b]);
    const { result } = renderHook(() => useMultiScanner(), { wrapper });
    let old: Promise<Round>;
    act(() => {
      old = result.current.executeScanAll(PROTOCOL, [DEVICE_A, DEVICE_B]);
    });
    await waitFor(() => expect(result.current.deviceStates[0].status).toBe("done"));
    await act(async () => {
      await result.current.cancelAll();
      result.current.reset();
      const next = await result.current.executeScanAll(PROTOCOL, [DEVICE_A, DEVICE_B]);
      expect(next.successes).toHaveLength(2);
      late.resolve({ device_battery: 20 });
      expect((await old).successes).toEqual([]);
    });
    await waitFor(() => expect(result.current.lastRound?.successes).toHaveLength(2));
    expect(result.current.deviceStates.map((s) => s.status)).toEqual(["done", "done"]);
    expect(
      useScannerCommandExecutorStore.getState().executors.get(DEVICE_B.id)?.commandResponse,
    ).toEqual({ device_battery: 90 });
    expect(client.getQueryData(connectionKeys.battery(DEVICE_A.id))).toBe(80);
    expect(client.getQueryData(connectionKeys.battery(DEVICE_B.id))).toBe(90);
  });

  it("rejects malformed MultispeQ code and Ambyte over a generic connection but permits inline commands", async () => {
    const a = entry(DEVICE_A);
    const b = entry(DEVICE_B, { identity: { family: "generic", raw: {} } });
    setEntries([a, b]);
    const { result } = renderHook(() => useMultiScanner(), { wrapper });
    await act(async () => {
      const round = await result.current.executeScanAssignments([
        { device: DEVICE_A, family: "multispeq", command: [{ pulses: "bad" }] },
        { device: DEVICE_B, family: "ambyte", command: [{ mode: "sample" }] },
      ]);
      expect(round.failures).toHaveLength(2);
    });
    expect(result.current.deviceStates.map((s) => s.status)).toEqual(["error", "error"]);
    expect(a.executor.execute).not.toHaveBeenCalled();
    expect(b.executor.execute).not.toHaveBeenCalled();
    vi.mocked(b.executor.execute).mockResolvedValue({ ok: true });
    await act(async () => {
      const round = await result.current.executeScanAssignments([
        {
          device: DEVICE_B,
          command: resolveInlineCommand({ format: "yaml", content: "mode: sample" }),
        },
      ]);
      expect(round.successes).toHaveLength(1);
    });
    expect(b.executor.execute).toHaveBeenCalledWith({ mode: "sample" }, undefined);
  });

  it("blocks even a generic or untyped protocol on an identified Ambyte while accepting YAML commands", async () => {
    const b = entry(DEVICE_B, { identity: { family: "generic", commandsOnly: true, raw: {} } });
    vi.mocked(b.executor.execute).mockResolvedValue({ ok: true });
    setEntries([b]);
    const { result } = renderHook(() => useMultiScanner(), { wrapper });
    await act(async () => {
      for (const family of ["generic", undefined]) {
        const round = await result.current.executeScanAll({ family, code: [{ mode: "sample" }] }, [
          DEVICE_B,
        ]);
        expect(round.failures).toHaveLength(1);
      }
      expect(b.executor.execute).not.toHaveBeenCalled();
      const round = await result.current.executeScanAssignments([
        {
          device: DEVICE_B,
          command: resolveInlineCommand({ format: "yaml", content: "mode: sample" }),
        },
      ]);
      expect(round.successes).toHaveLength(1);
    });
    expect(b.executor.execute).toHaveBeenCalledExactlyOnceWith({ mode: "sample" }, undefined);
  });

  it("checks broadcast protocol shape without a family and skips MultispeQ rules for generic protocols", async () => {
    const device = entry(DEVICE_A, { identity: { family: "generic", raw: {} } });
    vi.mocked(device.executor.execute).mockResolvedValue({ ok: true });
    setEntries([device]);
    const { result } = renderHook(() => useMultiScanner(), { wrapper });
    await act(async () => {
      const bad = await result.current.executeScanAll({ code: [] }, [DEVICE_A]);
      expect(bad.failures).toHaveLength(1);
      const generic = await result.current.executeScanAll(
        { family: "generic", code: [{ pulses: "custom" }] },
        [DEVICE_A],
      );
      expect(generic.successes).toHaveLength(1);
    });
    expect(device.executor.execute).toHaveBeenCalledOnce();
  });

  it("discards a late identification failure when the retry has already completed", async () => {
    const a = entry(DEVICE_A);
    const gate = deferred<void>();
    vi.mocked(a.executor.getIdentity).mockImplementationOnce(async () => {
      await gate.promise;
      throw new Error("old identity");
    });
    vi.mocked(a.executor.execute).mockResolvedValue({ ok: true });
    setEntries([a]);
    const { result } = renderHook(() => useMultiScanner(), { wrapper });
    let old: Promise<Round>;
    act(() => {
      old = result.current.executeScanAll(PROTOCOL, [DEVICE_A]);
    });
    await waitFor(() => expect(a.executor.getIdentity).toHaveBeenCalledOnce());
    await act(async () => {
      result.current.reset();
      await result.current.executeScanAll(PROTOCOL, [DEVICE_A]);
      gate.resolve();
      expect((await old).successes).toEqual([]);
    });
    expect(result.current.deviceStates[0].status).toBe("done");
    expect(a.executor.execute).toHaveBeenCalledOnce();
  });

  it("runs each assignment's own command; devices without one sit the round out", async () => {
    setEntries([entry(DEVICE_A), entry(DEVICE_B)]);
    const executeCommandOn = vi.fn().mockResolvedValue({ ok: 1 });
    useScannerCommandExecutorStore.setState({ executeCommandOn });

    const { result } = renderHook(() => useMultiScanner(), { wrapper });

    const commandA = [{ _protocol_set_: [{ v: "a" }] }];
    let round: Round | undefined;
    await act(async () => {
      round = await result.current.executeScanAssignments([
        { device: DEVICE_A, command: commandA, protocolId: "proto-a", protocolName: "A" },
      ]);
    });

    expect(executeCommandOn).toHaveBeenCalledTimes(1);
    expect(executeCommandOn).toHaveBeenCalledWith(DEVICE_A.id, commandA);
    expect(round?.successes.map((s) => s.device.id)).toEqual([DEVICE_A.id]);
    expect(round?.failures).toEqual([]);
  });

  it("merges pre-resolved failures into the round without touching the devices", async () => {
    setEntries([entry(DEVICE_A), entry(DEVICE_B)]);
    const executeCommandOn = vi.fn().mockResolvedValue({ device_battery: 55 });
    useScannerCommandExecutorStore.setState({ executeCommandOn });

    const { result } = renderHook(() => useMultiScanner(), { wrapper });

    let round: Round | undefined;
    await act(async () => {
      round = await result.current.executeScanAssignments(
        [{ device: DEVICE_A, command: "battery" }],
        [{ device: DEVICE_B, error: new Error("Protocol code is unavailable") }],
      );
    });

    expect(executeCommandOn).toHaveBeenCalledTimes(1);
    expect(round?.successes.map((s) => s.device.id)).toEqual([DEVICE_A.id]);
    expect(round?.failures).toEqual([
      { device: DEVICE_B, error: new Error("Protocol code is unavailable") },
    ]);
    expect(result.current.deviceStates[1].status).toBe("error");
    // Battery patching applies to assignment rounds too.
    expect(client.getQueryData(connectionKeys.battery(DEVICE_A.id))).toBe(55);
  });

  it("returns an empty round without devices", async () => {
    const { result } = renderHook(() => useMultiScanner(), { wrapper });

    let round: Round | undefined;
    await act(async () => {
      round = await result.current.executeScanAll(PROTOCOL, []);
    });

    expect(round).toEqual({ successes: [], failures: [] });
  });

  it("cancelAll and reset delegate to the executor store", async () => {
    const cancelAll = vi.fn().mockResolvedValue(undefined);
    const reset = vi.fn();
    useScannerCommandExecutorStore.setState({ cancelAll, reset });

    const { result } = renderHook(() => useMultiScanner(), { wrapper });
    await act(async () => {
      await result.current.cancelAll();
      result.current.reset();
    });

    expect(cancelAll).toHaveBeenCalled();
    expect(reset).toHaveBeenCalled();
  });
});
