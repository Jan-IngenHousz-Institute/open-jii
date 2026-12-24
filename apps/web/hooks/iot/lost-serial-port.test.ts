import { SimulatedSerial } from "@/test/simulated-serial";
import { act, assertExists, renderHook } from "@/test/test-utils";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CaptureProcedure, CommandResult } from "@repo/iot";
import { MiniParReference } from "@repo/iot";

import { useCalibrationRig } from "./useCalibrationRig/useCalibrationRig";
import { useIotCommunication } from "./useIotCommunication/useIotCommunication";
import { useIotConnections } from "./useIotConnections/useIotConnections";
import { useIotGroupConnections } from "./useIotGroupConnections/useIotGroupConnections";

/** A page's hold on the unit: it goes on asking after the hook let the unit go, as a run does. */
interface Hold {
  ask(): Promise<unknown>;
  connect(): Promise<void>;
  isConnected(): boolean;
}

const RIG: CaptureProcedure = {
  instruments: [
    { role: "dut" },
    { role: "par_ref", handshake: "Par_REF", model: new MiniParReference().model },
  ],
  steps: [
    { kind: "read", series: "par", read: [{ instrument: "par_ref", command: "par", as: "ref" }] },
  ],
};

function miniParAnswer(line: string): string {
  if (line === "hello") return "MiniPAR,1.1,1.05\r\n";
  if (line === "get_name") return "Par_REF\r\n";
  if (line === "par") return "412.50\r\n";
  return "error:unknown_command\r\n";
}

async function dataOf(command: Promise<CommandResult>): Promise<unknown> {
  const { success, data, error } = await command;
  if (!success) throw error ?? new Error("Failed without a reason");
  return data;
}

const HOLDERS: Record<string, () => Promise<Hold>> = {
  "the protocol runner and the config delivery": async () => {
    const { result } = renderHook(() => useIotCommunication("minipar", "serial"));
    const connect = () => act(() => result.current.connect());
    await connect();
    const { driver } = result.current;
    assertExists(driver);

    return {
      ask: () => dataOf(driver.execute("par")),
      connect,
      isConnected: () => result.current.isConnected,
    };
  },
  "a calibration's unit and a workbook's device": async () => {
    const { result } = renderHook(() => useIotConnections("minipar"));
    const connect = () => act(() => result.current.connect("serial"));
    await connect();
    const [{ driver }] = result.current.connections;

    return {
      ask: () => dataOf(driver.execute("par")),
      connect,
      isConnected: () => result.current.connections.length > 0,
    };
  },
  "a group's bench": async () => {
    const { result } = renderHook(() => useIotGroupConnections({ waitsForAmbyte: false }));
    const connect = () => act(() => result.current.connect("serial"));
    await connect();
    const [{ state }] = result.current.units;
    if (state.kind !== "connected") throw new Error(`The unit is ${state.kind}`);

    return {
      ask: () => dataOf(state.driver.execute("par")),
      connect,
      isConnected: () => result.current.units.some((unit) => unit.state.kind === "connected"),
    };
  },
  "a calibration's reference instrument": async () => {
    const { result } = renderHook(() => useCalibrationRig(RIG, undefined));
    const connect = () => act(() => result.current.connectRole("par_ref"));
    await connect();
    const read = result.current.bindings.par_ref?.read;
    assertExists(read);

    return {
      ask: () => dataOf(read.execute("par")),
      connect,
      isConnected: () => result.current.bindings.par_ref !== undefined,
    };
  },
};

const HOLDS = Object.entries(HOLDERS);

describe("a serial port lost while a page holds its unit", () => {
  const consoleError = vi.spyOn(console, "error");
  const consoleWarn = vi.spyOn(console, "warn");
  let serial: SimulatedSerial;

  beforeEach(() => {
    serial = new SimulatedSerial(miniParAnswer);
    Object.defineProperty(navigator, "serial", { value: serial, configurable: true });
    consoleError.mockImplementation(() => undefined);
    consoleWarn.mockImplementation(() => undefined);
  });

  afterEach(() => {
    Reflect.deleteProperty(navigator, "serial");
  });

  afterAll(() => {
    consoleError.mockRestore();
    consoleWarn.mockRestore();
  });

  const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));

  describe.each(HOLDS)("by %s", (_holder, hold) => {
    it.each(["together with", "after"])(
      "names the loss to whoever asks, when the browser's event comes %s the read error",
      async (order) => {
        const unit = await hold();
        await expect(unit.ask()).resolves.toBeDefined();
        serial.isSilent = true;
        const waiting = unit.ask().catch((error: unknown) => error);
        await vi.waitFor(() =>
          expect(serial.heard.filter((line) => line === "par")).toHaveLength(2),
        );

        await act(async () => {
          serial.loseStreams();
          if (order === "after") await nextTask();
          serial.announceGone();
        });

        await expect(unit.ask()).rejects.toThrow("The device has been lost.");
        await expect(waiting).resolves.toMatchObject({ message: "The device has been lost." });
        expect(unit.isConnected()).toBe(false);
        const logged = consoleError.mock.calls.map(([message]) => String(message));
        expect(logged.filter((message) => message !== "Error reading from serial port:")).toEqual(
          [],
        );
      },
    );

    it("opens the port again once its reads gave up", async () => {
      const unit = await hold();

      for (let error = 0; error < 10; error += 1) {
        serial.breakLine();
        await act(nextTask);
      }
      expect(unit.isConnected()).toBe(false);
      await expect(unit.ask()).rejects.toThrow("Framing error");

      await unit.connect();

      expect(unit.isConnected()).toBe(true);
    });
  });
});
