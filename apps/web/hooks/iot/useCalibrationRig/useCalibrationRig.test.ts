import { RunningFlashes } from "@/hooks/iot/useBenchFlash/running-flashes";
import { createBenchInstrumentDeclaration } from "@/test/factories";
import { renderHook, act, assertExists } from "@/test/test-utils";
import { describe, it, expect, onTestFinished, vi, beforeEach } from "vitest";

import type { BenchInstrumentBaudRate } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";
import type {
  CaptureProcedure,
  IDeviceDriver,
  IReopenableTransportAdapter,
  SerialPortSettings,
} from "@repo/iot";
import {
  AmbitDriver,
  DECLARED_MODEL_PREFIX,
  KIPRIM_COMMANDS,
  KiprimDcSource,
  MINIPAR_COMMANDS,
  MicroPythonParReference,
  MiniParDriver,
  MiniParReference,
} from "@repo/iot";
import { ChooserClosedError } from "@repo/iot/transport/web";

import {
  REFERENCE_MAC,
  declaredPort,
  miniParReferencePort,
  referencePort,
  supplyPort,
  unknownPort,
} from "./bench-ports";
import type { RigRole, RigRoleStatus } from "./useCalibrationRig";
import { rigSignature, useCalibrationRig } from "./useCalibrationRig";

const mockOpenSerialPort =
  vi.fn<(settings: SerialPortSettings) => Promise<IReopenableTransportAdapter>>();
const mockRequestPort = vi.fn<() => Promise<unknown>>();

// The browser's port picker, so a test sees the settings a port was really opened with.
vi.mock("@repo/iot/transport/web", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  WebSerialAdapter: {
    requestPort: () => mockRequestPort(),
    connect: (_port: unknown, settings: SerialPortSettings) => mockOpenSerialPort(settings),
  },
}));

const SUPPLY_HANDSHAKE = new KiprimDcSource().identityToken;
const SUPPLY_MODEL = new KiprimDcSource().model;
const REFERENCE_HANDSHAKE = new MicroPythonParReference().identityToken;

/** Declaration order deliberately differs from the order the steps reach for each role. */
const PROCEDURE: CaptureProcedure = {
  instruments: [
    { role: "dut" },
    { role: "par_ref", handshake: REFERENCE_HANDSHAKE },
    { role: "lamp", handshake: SUPPLY_HANDSHAKE },
    { role: "stray_ref", handshake: REFERENCE_HANDSHAKE },
  ],
  steps: [
    {
      kind: "sweep",
      series: "par_sweep",
      stimulus: { instrument: "lamp", set: "current_a", values: [0.8, 2.4, 0] },
      read: [
        { instrument: "dut", command: "get_par", as: "par_raw" },
        { instrument: "par_ref", command: "par", as: "par_ref" },
      ],
    },
    {
      kind: "read",
      series: "stray_light",
      optional: true,
      read: [{ instrument: "stray_ref", command: "par", as: "stray" }],
    },
  ],
};

function statusOf(rig: { roles: RigRole[] }, role: string): RigRoleStatus | undefined {
  return rig.roles.find((entry) => entry.role === role)?.status;
}

function replyOf(status: RigRoleStatus | undefined): string {
  if (
    status?.kind !== "connected" &&
    status?.kind !== "mismatch" &&
    status?.kind !== "nameMismatch"
  ) {
    throw new Error(`A ${status?.kind ?? "missing"} role carries no identity reply`);
  }
  return status.reply;
}

function repliesOf(status: RigRoleStatus | undefined): string[] {
  if (status?.kind !== "unrecognised") {
    throw new Error(`A ${status?.kind ?? "missing"} role was recognised, or never probed`);
  }
  return status.replies;
}

describe("useCalibrationRig", () => {
  beforeEach(() => {
    mockOpenSerialPort.mockReset();
    mockRequestPort.mockReset();
  });

  it("lists one row per declared bench instrument, in declaration order, marking which a run needs", () => {
    const { result } = renderHook(() => useCalibrationRig(PROCEDURE, undefined));

    expect(result.current.roles.map((entry) => entry.role)).toEqual([
      "par_ref",
      "lamp",
      "stray_ref",
    ]);
    expect(result.current.roles.map((entry) => entry.required)).toEqual([true, true, false]);
    expect(result.current.roles.every((entry) => entry.status.kind === "idle")).toBe(true);
    expect(result.current.isConnecting).toBe(false);
  });

  it("lists nothing while no procedure is loaded", () => {
    const { result } = renderHook(() => useCalibrationRig(undefined, undefined));

    expect(result.current.roles).toEqual([]);
    expect(result.current.bindings).toEqual({});
  });

  it("binds a supply to its role and exposes a setpoint binding for it", async () => {
    const port = supplyPort();
    mockOpenSerialPort.mockResolvedValue(port.transport);

    const { result } = renderHook(() => useCalibrationRig(PROCEDURE, undefined));
    await act(() => result.current.connectRole("lamp"));

    const lamp = statusOf(result.current, "lamp");
    expect(lamp).toMatchObject({ kind: "connected", model: SUPPLY_MODEL });
    expect(replyOf(lamp)).toContain(SUPPLY_HANDSHAKE);
    expect(result.current.bindings.lamp?.read).toBeUndefined();
    expect(result.current.hasEveryRequiredRole).toBe(false);

    const setpoint = result.current.bindings.lamp?.setpoint;
    assertExists(setpoint);
    await act(() => setpoint.applySetpoint("current_a", 1.5));

    expect(port.sent.at(-1)).toBe(KIPRIM_COMMANDS.setCurrent(1.5));
  });

  it("reads a reference sensor through the role that declared it", async () => {
    const port = referencePort([118.5, 0.4]);
    mockOpenSerialPort.mockResolvedValue(port.transport);

    const { result } = renderHook(() => useCalibrationRig(PROCEDURE, undefined));
    await act(() => result.current.connectRole("par_ref"));

    const read = result.current.bindings.par_ref?.read;
    assertExists(read);

    await expect(read.execute("par")).resolves.toEqual({ success: true, data: 118.5 });
    await expect(read.execute("par")).resolves.toEqual({ success: true, data: 0.4 });
  });

  it("refuses a port whose instrument is not the one the role declared, closes it, and reports what answered", async () => {
    const port = supplyPort();
    mockOpenSerialPort.mockResolvedValue(port.transport);

    const { result } = renderHook(() => useCalibrationRig(PROCEDURE, undefined));
    await act(() => result.current.connectRole("par_ref"));

    const parRef = statusOf(result.current, "par_ref");
    expect(parRef).toMatchObject({ kind: "mismatch" });
    expect(replyOf(parRef)).toContain(SUPPLY_HANDSHAKE);
    expect(result.current.bindings.par_ref).toBeUndefined();
    expect(port.transport.isConnected()).toBe(false);
    expect(port.sent.at(-1)).toBe(KIPRIM_COMMANDS.setCurrent(0));
  });

  it("reports a port nothing identified with what it answered, and closes it", async () => {
    const port = unknownPort("DATALOGGER, 8 channel, 2.1");
    mockOpenSerialPort.mockResolvedValue(port.transport);

    const { result } = renderHook(() => useCalibrationRig(PROCEDURE, undefined));
    await act(() => result.current.connectRole("lamp"));

    expect(repliesOf(statusOf(result.current, "lamp"))).toContain("DATALOGGER, 8 channel, 2.1");
    expect(result.current.bindings.lamp).toBeUndefined();
    expect(port.transport.isConnected()).toBe(false);
  });

  it("reports a port that could not be opened", async () => {
    mockOpenSerialPort.mockRejectedValue(new Error("No port was selected"));

    const { result } = renderHook(() => useCalibrationRig(PROCEDURE, undefined));
    await act(() => result.current.connectRole("lamp"));

    expect(statusOf(result.current, "lamp")).toEqual({
      kind: "failed",
      message: "No port was selected",
    });
    expect(result.current.isConnecting).toBe(false);
  });

  it("says in the operator's language that a flash still runs on the port, and what to do", async () => {
    const holder = { uses: () => true };
    RunningFlashes.add(holder);
    onTestFinished(() => RunningFlashes.remove(holder));

    const { result } = renderHook(() => useCalibrationRig(PROCEDURE, undefined));
    await act(() => result.current.connectRole("lamp"));

    expect(statusOf(result.current, "lamp")).toEqual({
      kind: "failed",
      message: "iot.devices.firmware.flash.portFlashing",
    });
    expect(mockOpenSerialPort).not.toHaveBeenCalled();
  });

  it("leaves a role as it was when the browser's list is closed without a choice", async () => {
    const { result } = renderHook(() => useCalibrationRig(PROCEDURE, undefined));
    mockRequestPort.mockRejectedValueOnce(new ChooserClosedError());
    await act(() => result.current.connectRole("lamp"));

    expect(statusOf(result.current, "lamp")).toEqual({ kind: "idle" });
    expect(mockOpenSerialPort).not.toHaveBeenCalled();
  });

  it("keeps a port nothing recognised to be asked again when the list is closed over it", async () => {
    const port = unknownPort("HELLO");
    mockOpenSerialPort.mockResolvedValue(port.transport);
    const { result } = renderHook(() => useCalibrationRig(PROCEDURE, undefined));
    await act(() => result.current.connectRole("lamp"));
    const unrecognised = statusOf(result.current, "lamp");

    mockRequestPort.mockRejectedValueOnce(new ChooserClosedError());
    await act(() => result.current.connectRole("lamp"));

    expect(unrecognised?.kind).toBe("unrecognised");
    expect(statusOf(result.current, "lamp")).toEqual(unrecognised);
    await expect(
      result.current.askRole("lamp", { command: "ID?", baudRate: 9600, lineEnding: "crlf" }),
    ).resolves.toBeDefined();
  });

  it("returns a connected supply to rest without closing its port", async () => {
    const port = supplyPort();
    mockOpenSerialPort.mockResolvedValue(port.transport);

    const { result } = renderHook(() => useCalibrationRig(PROCEDURE, undefined));
    await act(() => result.current.connectRole("lamp"));

    const setpoint = result.current.bindings.lamp?.setpoint;
    assertExists(setpoint);
    await act(() => setpoint.applySetpoint("current_a", 2.4));

    await act(() => result.current.rest());

    expect(port.sent.at(-1)).toBe(KIPRIM_COMMANDS.setCurrent(0));
    expect(port.transport.isConnected()).toBe(true);
    expect(statusOf(result.current, "lamp")?.kind).toBe("connected");
  });

  it("closes every port on shutdownAll and forgets the roles", async () => {
    const lamp = supplyPort();
    const reference = referencePort([80]);
    mockOpenSerialPort
      .mockResolvedValueOnce(lamp.transport)
      .mockResolvedValueOnce(reference.transport);

    const { result } = renderHook(() => useCalibrationRig(PROCEDURE, undefined));
    await act(() => result.current.connectRole("lamp"));
    await act(() => result.current.connectRole("par_ref"));

    await act(() => result.current.shutdownAll());

    expect(lamp.sent.at(-1)).toBe(KIPRIM_COMMANDS.setCurrent(0));
    expect(lamp.transport.isConnected()).toBe(false);
    expect(reference.transport.isConnected()).toBe(false);
    // A port reports its own close through the disconnect callback; that must not send
    // the supply's rest again into a port that is already gone.
    expect(lamp.refused).toEqual([]);
    expect(reference.refused).toEqual([]);
    expect(result.current.roles.every((entry) => entry.status.kind === "idle")).toBe(true);
    expect(result.current.bindings).toEqual({});
  });

  it("disconnects one role and leaves the rest of the rig connected", async () => {
    const lamp = supplyPort();
    const reference = referencePort([80]);
    mockOpenSerialPort
      .mockResolvedValueOnce(lamp.transport)
      .mockResolvedValueOnce(reference.transport);

    const { result } = renderHook(() => useCalibrationRig(PROCEDURE, undefined));
    await act(() => result.current.connectRole("lamp"));
    await act(() => result.current.connectRole("par_ref"));

    await act(() => result.current.disconnectRole("lamp"));

    expect(statusOf(result.current, "lamp")).toEqual({ kind: "idle" });
    expect(lamp.sent.at(-1)).toBe(KIPRIM_COMMANDS.setCurrent(0));
    expect(lamp.transport.isConnected()).toBe(false);
    expect(statusOf(result.current, "par_ref")?.kind).toBe("connected");
    expect(reference.transport.isConnected()).toBe(true);

    // A role nothing is plugged into is a no-op.
    await act(() => result.current.disconnectRole("stray_ref"));

    expect(statusOf(result.current, "par_ref")?.kind).toBe("connected");
  });

  // A port reporting itself gone is a read-loop failure, not proof the writer is dead, so
  // forgetting the role would leave the supply driving its last current with nothing left
  // that could reach it.
  it("releases a role whose port reports itself disconnected", async () => {
    const port = supplyPort();
    mockOpenSerialPort.mockResolvedValue(port.transport);

    const { result } = renderHook(() => useCalibrationRig(PROCEDURE, undefined));
    await act(() => result.current.connectRole("lamp"));
    port.sent.length = 0;

    await act(async () => {
      port.emitStatus(false);
      await Promise.resolve();
    });

    expect(statusOf(result.current, "lamp")).toEqual({ kind: "idle" });
    expect(result.current.bindings.lamp).toBeUndefined();
    expect(port.sent).toEqual([KIPRIM_COMMANDS.setCurrent(0)]);
    expect(port.disconnects).toBe(1);
  });

  it("discards a connect that lands after shutdownAll, closing its port", async () => {
    const port = supplyPort();
    let openPort: (transport: IReopenableTransportAdapter) => void = () => undefined;
    mockOpenSerialPort.mockReturnValue(
      new Promise<IReopenableTransportAdapter>((resolve) => {
        openPort = resolve;
      }),
    );

    const { result } = renderHook(() => useCalibrationRig(PROCEDURE, undefined));

    let connecting = Promise.resolve();
    act(() => {
      connecting = result.current.connectRole("lamp");
    });

    expect(statusOf(result.current, "lamp")).toEqual({ kind: "connecting" });
    expect(result.current.isConnecting).toBe(true);

    await act(() => result.current.shutdownAll());
    await act(async () => {
      openPort(port.transport);
      await connecting;
    });

    expect(statusOf(result.current, "lamp")).toEqual({ kind: "idle" });
    expect(result.current.bindings.lamp).toBeUndefined();
    expect(port.transport.isConnected()).toBe(false);
  });

  it("hasEveryRequiredRole ignores a role only an optional step reads", async () => {
    const lamp = supplyPort();
    const reference = referencePort([80]);
    mockOpenSerialPort
      .mockResolvedValueOnce(lamp.transport)
      .mockResolvedValueOnce(reference.transport);

    const { result } = renderHook(() => useCalibrationRig(PROCEDURE, undefined));
    await act(() => result.current.connectRole("lamp"));
    await act(() => result.current.connectRole("par_ref"));

    expect(statusOf(result.current, "stray_ref")).toEqual({ kind: "idle" });
    expect(result.current.hasEveryRequiredRole).toBe(true);
  });

  // The device under test is one role of the rig, and it latches what a sweep wrote to
  // it exactly as the lamp does, so the rig is what returns it to rest.
  describe("the device under test", () => {
    /** `refuseAfter` writes succeed, everything past that answers as a closed port would. */
    function fakeAmbit(refuseAfter = Number.POSITIVE_INFINITY) {
      const sent: string[] = [];
      const driver: IDeviceDriver = {
        family: "ambit",
        initialize: () => undefined,
        execute: (command: string | object) => {
          sent.push(typeof command === "string" ? command : JSON.stringify(command));
          return Promise.resolve(
            sent.length > refuseAfter
              ? { success: false, error: new Error("port closed") }
              : { success: true },
          );
        },
        destroy: () => Promise.resolve(),
      };

      return { driver, sent };
    }

    it("binds the device as a role the procedure can read and drive", () => {
      const { driver } = fakeAmbit();

      const { result } = renderHook(() => useCalibrationRig(PROCEDURE, driver));

      const dut = result.current.bindings.dut;
      expect(dut?.read).toBe(driver);
      expect(dut?.setpoint).toBeDefined();
    });

    it("offers no setpoint for a family that drives none", () => {
      const { driver } = fakeAmbit();
      const minipar: IDeviceDriver = { ...driver, family: "minipar" };

      const { result } = renderHook(() => useCalibrationRig(PROCEDURE, minipar));

      expect(result.current.bindings.dut?.read).toBe(minipar);
      expect(result.current.bindings.dut?.setpoint).toBeUndefined();
    });

    // The name write's limits and readback are the family driver's own.
    it.each([
      ["an Ambit", new AmbitDriver(), 14],
      ["a MiniPAR", new MiniParDriver(), 19],
    ])("binds %s's name with its family's limit", (_family, driver, maxLength) => {
      const { result } = renderHook(() => useCalibrationRig(PROCEDURE, driver));

      expect(result.current.bindings.dut?.name?.maxLength).toBe(maxLength);
    });

    it("binds no name for a family that takes none", () => {
      const { driver } = fakeAmbit();

      const { result } = renderHook(() => useCalibrationRig(PROCEDURE, driver));

      expect(result.current.bindings.dut?.name).toBeUndefined();
    });

    it("binds nothing while no device is connected", () => {
      const { result } = renderHook(() => useCalibrationRig(PROCEDURE, undefined));

      expect(result.current.bindings.dut).toBeUndefined();
    });

    it("returns a setpoint the run drove back to its safe level when the rig rests", async () => {
      const { driver, sent } = fakeAmbit();
      const { result } = renderHook(() => useCalibrationRig(PROCEDURE, driver));

      await act(async () => {
        await result.current.bindings.dut?.setpoint?.applySetpoint("led_setting", 250);
      });
      sent.length = 0;

      await act(async () => {
        await result.current.rest();
      });

      expect(sent).toEqual(["arrun1,1,1,2,0,0,1,0,1,0,1,\n,"]);
    });

    // The device's port belongs to the connection hook, which closes it on the same unmount.
    // Queued behind the bench's writes, its rest would lose the port mid-command.
    it("rests the device before the bench, whose ports it owns itself", async () => {
      const order: string[] = [];
      const lamp = supplyPort();
      const write = lamp.transport.send;
      lamp.transport.send = (data: string) => {
        order.push("lamp");
        return write(data);
      };
      mockOpenSerialPort.mockResolvedValueOnce(lamp.transport);

      const { driver } = fakeAmbit();
      driver.execute = () => {
        order.push("dut");
        return Promise.resolve({ success: true });
      };

      const { result } = renderHook(() => useCalibrationRig(PROCEDURE, driver));
      await act(() => result.current.connectRole("lamp"));
      await act(async () => {
        await result.current.bindings.dut?.setpoint?.applySetpoint("led_setting", 250);
      });
      order.length = 0;

      await act(async () => {
        await result.current.rest();
      });

      expect(order).toEqual(["dut", "lamp"]);
    });

    it("returns it to rest when the wizard unmounts", async () => {
      const { driver, sent } = fakeAmbit();
      const { result, unmount } = renderHook(() => useCalibrationRig(PROCEDURE, driver));

      await act(async () => {
        await result.current.bindings.dut?.setpoint?.applySetpoint("led_setting", 250);
      });
      sent.length = 0;

      unmount();
      await act(async () => {
        await Promise.resolve();
      });

      expect(sent).toEqual(["arrun1,1,1,2,0,0,1,0,1,0,1,\n,"]);
    });

    // A device that would not go dark was reported to nobody: the failure was logged and
    // the rig said it had rested. The operator is the only one who can act on it.
    it("says which console refused to go back to rest rather than swallowing it", async () => {
      const { driver } = fakeAmbit(1);
      const { result } = renderHook(() => useCalibrationRig(PROCEDURE, driver));

      await act(async () => {
        await result.current.bindings.dut?.setpoint?.applySetpoint("led_setting", 250);
      });

      const refused = [{ name: "device", mayStillBeOn: true, message: "port closed" }];
      expect(await act(() => result.current.rest())).toEqual(refused);
      expect(result.current.restFailures).toEqual(refused);
    });

    it("says nothing of a console that refuses everything when the run drove no light on it", async () => {
      const { driver } = fakeAmbit(0);
      const { result } = renderHook(() => useCalibrationRig(PROCEDURE, driver));

      expect(await act(() => result.current.rest())).toEqual([]);
    });

    describe("lost while it was lit", () => {
      async function loseDevice(driver: IDeviceDriver, setpoint: string) {
        const initialProps: { dut?: IDeviceDriver } = { dut: driver };
        const rendered = renderHook(
          ({ dut }) => useCalibrationRig(PROCEDURE, dut, { deviceName: dut && "MultispeQ 12" }),
          { initialProps },
        );
        await act(async () => {
          await rendered.result.current.bindings.dut?.setpoint?.applySetpoint(setpoint, 200);
        });
        rendered.rerender({});
        return rendered;
      }

      function fakeMultispeq(refuseAfter?: number) {
        const { driver, sent } = fakeAmbit(refuseAfter);
        const multispeq: IDeviceDriver = { ...driver, family: "multispeq" };
        return { driver: multispeq, sent };
      }

      async function reconnect(
        { rerender }: Pick<Awaited<ReturnType<typeof loseDevice>>, "rerender">,
        dut: IDeviceDriver,
      ) {
        await act(async () => {
          rerender({ dut });
          await Promise.resolve();
        });
      }

      it("names a MultispeQ, whose battery keeps its light on, until it is back and switched off", async () => {
        const rendered = await loseDevice(fakeMultispeq().driver, "led_2");
        const { result } = rendered;
        const lost = [{ name: "MultispeQ 12", mayStillBeOn: true }];

        expect(await act(() => result.current.rest())).toEqual(lost);
        expect(result.current.restFailures).toEqual(lost);

        const { driver, sent } = fakeMultispeq();
        await reconnect(rendered, driver);

        expect(sent).toEqual(["ledDac+2+0+"]);
        expect(result.current.restFailures).toEqual([]);
        expect(await act(() => result.current.rest())).toEqual([]);
      });

      it("still names a MultispeQ that is back and refuses to switch its light off", async () => {
        const rendered = await loseDevice(fakeMultispeq().driver, "led_2");

        await reconnect(rendered, fakeMultispeq(0).driver);

        expect(rendered.result.current.restFailures).toEqual([
          { name: "MultispeQ 12", mayStillBeOn: true, message: "port closed" },
        ]);
      });

      it("says nothing of an Ambit, which went dark with its cable", async () => {
        const { result } = await loseDevice(fakeAmbit().driver, "led_setting");

        expect(await result.current.rest()).toEqual([]);
      });

      async function litAmbitThatRefuses() {
        const initialProps: { dut?: IDeviceDriver } = { dut: fakeAmbit(1).driver };
        const rendered = renderHook(({ dut }) => useCalibrationRig(PROCEDURE, dut), {
          initialProps,
        });
        await act(async () => {
          await rendered.result.current.bindings.dut?.setpoint?.applySetpoint("led_setting", 200);
        });
        return rendered;
      }

      // The write fails first, and the browser reports the port gone after it.
      it("no longer names an Ambit whose light refused to go out once its cable is out", async () => {
        const { result, rerender } = await litAmbitThatRefuses();
        await act(() => result.current.rest());
        expect(result.current.restFailures).toHaveLength(1);

        await act(async () => {
          rerender({});
          await Promise.resolve();
        });

        expect(result.current.restFailures).toEqual([]);
      });

      // Releasing the port leaves the cable in, and with it the power.
      it("names an Ambit released with its light on until the next one is connected", async () => {
        const { result, rerender } = await litAmbitThatRefuses();
        const refused = [{ name: "device", mayStillBeOn: true, message: "port closed" }];
        await act(() => result.current.rest({ isReleasingDevice: true }));

        await act(async () => {
          rerender({});
          await Promise.resolve();
        });
        expect(result.current.restFailures).toEqual(refused);

        await reconnect({ rerender }, fakeAmbit().driver);
        expect(result.current.restFailures).toEqual([]);
      });
    });
  });

  describe("a light lost to a pulled cable", () => {
    const LOST_LAMP = {
      name: SUPPLY_MODEL,
      mayStillBeOn: true,
      message: "The device has been lost.",
    };

    async function lampDrivenAt(amps: number) {
      const port = supplyPort();
      mockOpenSerialPort.mockResolvedValueOnce(port.transport);
      const { result } = renderHook(() => useCalibrationRig(PROCEDURE, undefined));
      await act(() => result.current.connectRole("lamp"));
      await act(async () => {
        await result.current.bindings.lamp?.setpoint?.applySetpoint("current_a", amps);
      });
      return { port, result };
    }

    it("is named when the bench is rested, and again when it closes", async () => {
      const { port, result } = await lampDrivenAt(2.4);

      port.loseWrites();
      act(() => port.emitStatus(false));

      expect(await act(() => result.current.rest())).toEqual([LOST_LAMP]);
      expect(statusOf(result.current, "lamp")).toEqual({ kind: "idle" });
      expect(await act(() => result.current.shutdownAll())).toEqual([LOST_LAMP]);
      expect(await act(() => result.current.shutdownAll())).toEqual([]);
    });

    // The failed write ends the sweep before the browser reports the port gone.
    it("is named once when the bench is rested before the port reports itself gone", async () => {
      const { port, result } = await lampDrivenAt(2.4);
      port.loseWrites();

      expect(await act(() => result.current.rest())).toEqual([LOST_LAMP]);
      act(() => port.emitStatus(false));

      expect(await act(() => result.current.rest())).toEqual([LOST_LAMP]);
    });

    it("is no longer named once its role is connected again", async () => {
      const { port, result } = await lampDrivenAt(2.4);
      port.loseWrites();
      act(() => port.emitStatus(false));
      mockOpenSerialPort.mockResolvedValueOnce(supplyPort().transport);

      await act(() => result.current.connectRole("lamp"));

      expect(await act(() => result.current.rest())).toEqual([]);
    });

    it("is not named when nothing had driven it since the bench was last rested", async () => {
      const { port, result } = await lampDrivenAt(2.4);
      await act(() => result.current.rest());
      port.loseWrites();
      act(() => port.emitStatus(false));

      expect(await act(() => result.current.rest())).toEqual([]);
    });
  });

  // Leaving a lamp driven because another instrument's port died is the one outcome a bench
  // must never see.
  it("rests every instrument even when one before it fails", async () => {
    const failing = supplyPort();
    const lamp = supplyPort();
    mockOpenSerialPort
      .mockResolvedValueOnce(failing.transport)
      .mockResolvedValueOnce(lamp.transport);
    const twoLamps: CaptureProcedure = {
      ...PROCEDURE,
      instruments: [
        { role: "dut" },
        { role: "side_lamp", handshake: SUPPLY_HANDSHAKE },
        { role: "lamp", handshake: SUPPLY_HANDSHAKE },
      ],
    };
    const { result } = renderHook(() => useCalibrationRig(twoLamps, undefined));
    await act(() => result.current.connectRole("side_lamp"));
    await act(() => result.current.connectRole("lamp"));
    failing.loseWrites();
    lamp.sent.length = 0;

    const failures = await act(() => result.current.rest());

    expect(failures.map(({ name }) => name)).toEqual([SUPPLY_MODEL]);
    expect(lamp.sent).toEqual([KIPRIM_COMMANDS.setCurrent(0)]);
  });

  describe("leaving the bench", () => {
    it("closes every port when the wizard unmounts", async () => {
      const supply = supplyPort();
      mockOpenSerialPort.mockResolvedValueOnce(supply.transport);
      const { result, unmount } = renderHook(() => useCalibrationRig(PROCEDURE, undefined));

      await act(async () => {
        await result.current.connectRole("lamp");
      });
      supply.sent.length = 0;

      unmount();
      await act(async () => {
        await Promise.resolve();
      });

      expect(supply.sent).toEqual([KIPRIM_COMMANDS.setCurrent(0)]);
      expect(supply.transport.isConnected()).toBe(false);
    });

    // A caller that has a procedure to stop first has to rest the bench after it, not
    // while a sweep is still driving setpoints into the same ports.
    it("leaves the teardown to a caller that asked to own it", async () => {
      const supply = supplyPort();
      mockOpenSerialPort.mockResolvedValueOnce(supply.transport);
      const { result, unmount } = renderHook(() =>
        useCalibrationRig(PROCEDURE, undefined, { shutdownOnUnmount: false }),
      );

      await act(async () => {
        await result.current.connectRole("lamp");
      });
      supply.sent.length = 0;

      unmount();
      await act(async () => {
        await Promise.resolve();
      });

      expect(supply.sent).toEqual([]);
      expect(supply.transport.isConnected()).toBe(true);
    });

    // A role of the same name in the next definition may want another instrument, so a
    // port bound under the old one must not satisfy it unchecked.
    // A handshake can name a unit rather than a model, so the reply alone does not say
    // whether the right equipment is on the port.
    it("refuses a port that answers the handshake but is not the instrument the role expects", async () => {
      const port = supplyPort();
      mockOpenSerialPort.mockResolvedValue(port.transport);
      const wrongModel: CaptureProcedure = {
        instruments: [
          { role: "dut" },
          { role: "lamp", handshake: SUPPLY_HANDSHAKE, model: "minipar-reference" },
        ],
        steps: [{ kind: "set", instrument: "lamp", set: "current_a", value: 0 }],
      };

      const { result } = renderHook(() => useCalibrationRig(wrongModel, undefined));
      await act(() => result.current.connectRole("lamp"));

      const status = statusOf(result.current, "lamp");
      expect(status).toMatchObject({ kind: "mismatch", model: SUPPLY_MODEL });
      expect(result.current.bindings.lamp).toBeUndefined();
      expect(port.transport.isConnected()).toBe(false);
    });

    it("binds a port whose instrument is the one the role names", async () => {
      const port = supplyPort();
      mockOpenSerialPort.mockResolvedValue(port.transport);
      const declared: CaptureProcedure = {
        instruments: [
          { role: "lamp", handshake: SUPPLY_HANDSHAKE, model: SUPPLY_MODEL },
          { role: "dut" },
        ],
        steps: [{ kind: "set", instrument: "lamp", set: "current_a", value: 0 }],
      };

      const { result } = renderHook(() => useCalibrationRig(declared, undefined));
      await act(() => result.current.connectRole("lamp"));

      expect(statusOf(result.current, "lamp")?.kind).toBe("connected");
      expect(result.current.bindings.lamp).toBeDefined();
    });

    it("lets the bench go when the procedure declares a different rig", async () => {
      const supply = supplyPort();
      mockOpenSerialPort.mockResolvedValueOnce(supply.transport);
      const { result, rerender } = renderHook(
        ({ procedure }: { procedure: CaptureProcedure | undefined }) =>
          useCalibrationRig(procedure, undefined),
        { initialProps: { procedure: PROCEDURE } },
      );

      await act(async () => {
        await result.current.connectRole("lamp");
      });
      expect(statusOf(result.current, "lamp")?.kind).toBe("connected");

      const otherBench: CaptureProcedure = {
        ...PROCEDURE,
        instruments: [{ role: "dut" }, { role: "lamp", handshake: "OTHER-SUPPLY" }],
      };
      rerender({ procedure: otherBench });
      await act(async () => {
        await Promise.resolve();
      });

      expect(statusOf(result.current, "lamp")?.kind).toBe("idle");
      expect(result.current.hasEveryRequiredRole).toBe(false);
      expect(supply.transport.isConnected()).toBe(false);
    });
  });
  // The bench never writes a name onto a bench instrument, so a lab whose references carry
  // no such name binds each one by hand, and the run keeps what the unit itself answered.
  describe("a reference named for its role", () => {
    const REFERENCE_MODEL = new MiniParReference().model;
    const NAMED_RIG: CaptureProcedure = {
      instruments: [
        { role: "dut" },
        { role: "lamp", handshake: SUPPLY_HANDSHAKE, model: SUPPLY_MODEL },
        { role: "par_ref", handshake: "Par_REF", model: REFERENCE_MODEL },
      ],
      steps: [
        {
          kind: "read",
          series: "par",
          read: [{ instrument: "par_ref", command: "par", as: "par_ref" }],
        },
      ],
    };

    function isRename(payload: string): boolean {
      return payload.startsWith(MINIPAR_COMMANDS.SET_NAME);
    }

    it("binds a reference that answers to its role's name", async () => {
      const port = miniParReferencePort("Par_REF");
      mockOpenSerialPort.mockResolvedValue(port.transport);

      const { result } = renderHook(() => useCalibrationRig(NAMED_RIG, undefined));
      await act(() => result.current.connectRole("par_ref"));

      expect(statusOf(result.current, "par_ref")).toMatchObject({
        kind: "connected",
        acceptedByOperator: false,
      });
      expect(result.current.bindings.par_ref).toBeDefined();
      expect(result.current.instruments).toContainEqual({
        role: "par_ref",
        connected: true,
        model: REFERENCE_MODEL,
        identityLine: "MiniPAR,1.1,1.05 | Par_REF",
        acceptedByOperator: false,
        serial: REFERENCE_MAC,
      });
    });

    it("records no serial for a reference whose firmware does not report one", async () => {
      const port = miniParReferencePort("Par_REF", null);
      mockOpenSerialPort.mockResolvedValue(port.transport);

      const { result } = renderHook(() => useCalibrationRig(NAMED_RIG, undefined));
      await act(() => result.current.connectRole("par_ref"));

      expect(statusOf(result.current, "par_ref")).toMatchObject({ kind: "connected" });
      expect(result.current.instruments).toContainEqual({
        role: "par_ref",
        connected: true,
        model: REFERENCE_MODEL,
        identityLine: "MiniPAR,1.1,1.05 | Par_REF",
        acceptedByOperator: false,
        serial: undefined,
      });
    });

    it("holds a reference of the right model under another name until the operator accepts it", async () => {
      const port = miniParReferencePort("NoName");
      mockOpenSerialPort.mockResolvedValue(port.transport);

      const { result } = renderHook(() => useCalibrationRig(NAMED_RIG, undefined));
      await act(() => result.current.connectRole("par_ref"));

      const held = statusOf(result.current, "par_ref");
      expect(held).toMatchObject({ kind: "nameMismatch", model: REFERENCE_MODEL });
      expect(replyOf(held)).toContain("NoName");
      expect(result.current.bindings.par_ref).toBeUndefined();
      expect(port.transport.isConnected()).toBe(true);

      act(() => result.current.acceptRole("par_ref"));

      expect(statusOf(result.current, "par_ref")).toMatchObject({
        kind: "connected",
        acceptedByOperator: true,
      });
      expect(result.current.bindings.par_ref).toBeDefined();
      expect(result.current.instruments).toContainEqual({
        role: "par_ref",
        connected: true,
        model: REFERENCE_MODEL,
        identityLine: "MiniPAR,1.1,1.05 | NoName",
        acceptedByOperator: true,
        serial: REFERENCE_MAC,
      });
      expect(port.sent.filter(isRename)).toEqual([]);
    });

    it("still refuses a unit of the wrong model, which nothing can accept", async () => {
      const port = supplyPort();
      mockOpenSerialPort.mockResolvedValue(port.transport);

      const { result } = renderHook(() => useCalibrationRig(NAMED_RIG, undefined));
      await act(() => result.current.connectRole("par_ref"));
      act(() => result.current.acceptRole("par_ref"));

      expect(statusOf(result.current, "par_ref")).toMatchObject({
        kind: "mismatch",
        model: SUPPLY_MODEL,
      });
      expect(result.current.bindings.par_ref).toBeUndefined();
      expect(port.transport.isConnected()).toBe(false);
    });

    it("lets the operator release a held reference instead", async () => {
      const port = miniParReferencePort("NoName");
      mockOpenSerialPort.mockResolvedValue(port.transport);

      const { result } = renderHook(() => useCalibrationRig(NAMED_RIG, undefined));
      await act(() => result.current.connectRole("par_ref"));
      await act(() => result.current.disconnectRole("par_ref"));

      expect(statusOf(result.current, "par_ref")).toEqual({ kind: "idle" });
      expect(port.transport.isConnected()).toBe(false);
    });

    it("releases a held reference whose port is pulled before the operator accepts it", async () => {
      const port = miniParReferencePort("NoName");
      mockOpenSerialPort.mockResolvedValue(port.transport);

      const { result } = renderHook(() => useCalibrationRig(NAMED_RIG, undefined));
      await act(() => result.current.connectRole("par_ref"));

      await act(async () => {
        port.emitStatus(false);
        await Promise.resolve();
      });
      act(() => result.current.acceptRole("par_ref"));

      expect(statusOf(result.current, "par_ref")).toEqual({ kind: "idle" });
      expect(result.current.bindings.par_ref).toBeUndefined();
      // The reference's driver closes its port and the rig hands it back too, as on any
      // release of this model, so the count is not one.
      expect(port.disconnects).toBeGreaterThan(0);
    });

    it("closes a held reference when the bench shuts down", async () => {
      const port = miniParReferencePort("NoName");
      mockOpenSerialPort.mockResolvedValue(port.transport);

      const { result } = renderHook(() => useCalibrationRig(NAMED_RIG, undefined));
      await act(() => result.current.connectRole("par_ref"));
      await act(() => result.current.shutdownAll());
      act(() => result.current.acceptRole("par_ref"));

      expect(statusOf(result.current, "par_ref")).toEqual({ kind: "idle" });
      expect(result.current.bindings.par_ref).toBeUndefined();
      expect(port.transport.isConnected()).toBe(false);
    });

    it("records a role nothing was connected to as not connected", () => {
      const { result } = renderHook(() => useCalibrationRig(NAMED_RIG, undefined));

      expect(result.current.instruments).toEqual([
        { role: "lamp", connected: false },
        { role: "par_ref", connected: false },
      ]);
    });
  });

  describe("a role a lab declared the instrument for", () => {
    const LAMP_DECLARATION = createBenchInstrumentDeclaration();
    const LAMP = LAMP_DECLARATION.latestRevision;
    const LAMP_MODEL = `${DECLARED_MODEL_PREFIX}${LAMP_DECLARATION.id}`;

    const DECLARED_RIG: CaptureProcedure = {
      instruments: [
        { role: "dut" },
        { role: "lamp", handshake: "DP832" },
        { role: "par_ref", handshake: REFERENCE_HANDSHAKE },
      ],
      steps: [
        {
          kind: "sweep",
          series: "par_sweep",
          stimulus: { instrument: "lamp", set: "current_a", values: [0.8] },
          read: [{ instrument: "par_ref", command: "par", as: "par_ref" }],
        },
      ],
    };

    function renderDeclaredRig(procedure = DECLARED_RIG) {
      return renderHook(() =>
        useCalibrationRig(procedure, undefined, { declarations: [LAMP_DECLARATION] }),
      );
    }

    it("probes the port at 115200 8N1 first, then connects it at the declaration's settings", async () => {
      const port = declaredPort(LAMP);
      mockOpenSerialPort.mockResolvedValue(port.transport);

      const { result } = renderDeclaredRig();
      await act(() => result.current.connectRole("lamp"));

      expect(statusOf(result.current, "lamp")).toMatchObject({
        kind: "connected",
        model: LAMP_MODEL,
        declaration: { name: LAMP.name, organizationId: LAMP_DECLARATION.organizationId },
      });
      expect(mockOpenSerialPort).toHaveBeenCalledExactlyOnceWith({
        baudRate: 115200,
        dataBits: 8,
        stopBits: 1,
        parity: "none",
      });
      expect(port.openings.slice(1)).toEqual([
        {
          settings: { baudRate: 9600, dataBits: 8, stopBits: 1, parity: "none" },
          sent: ["\r\n*IDN?\r\n"],
        },
      ]);
    });

    it("sends the declaration's setpoints and safe command to its role's port and no other", async () => {
      const lamp = declaredPort(LAMP);
      const reference = referencePort([80]);
      mockOpenSerialPort
        .mockResolvedValueOnce(reference.transport)
        .mockResolvedValueOnce(lamp.transport);

      const { result } = renderDeclaredRig();
      await act(() => result.current.connectRole("par_ref"));
      const referenceHeard = [...reference.sent];
      await act(() => result.current.connectRole("lamp"));

      const setpoint = result.current.bindings.lamp?.setpoint;
      assertExists(setpoint);
      await act(() => setpoint.applySetpoint("current_a", 1.5));
      await act(() => result.current.rest());

      expect(lamp.openings[1].sent).toEqual(["\r\n*IDN?\r\n", "CURR 1.500\r\n", "OUTP OFF\r\n"]);
      expect(reference.sent).toEqual(referenceHeard);
    });

    it("names a declared supply that may still be on by the name its lab gave it", async () => {
      const lamp = declaredPort(LAMP);
      mockOpenSerialPort.mockResolvedValue(lamp.transport);
      const { result } = renderDeclaredRig();
      await act(() => result.current.connectRole("lamp"));
      await act(async () => {
        await result.current.bindings.lamp?.setpoint?.applySetpoint("current_a", 1.5);
      });

      lamp.loseWrites();
      act(() => lamp.emitStatus(false));

      expect(await act(() => result.current.rest())).toEqual([
        { name: LAMP.name, mayStillBeOn: true, message: "The device has been lost." },
      ]);
    });

    it("refuses a value outside the declared limits before anything is sent", async () => {
      const lamp = declaredPort(LAMP);
      mockOpenSerialPort.mockResolvedValue(lamp.transport);

      const { result } = renderDeclaredRig();
      await act(() => result.current.connectRole("lamp"));
      const setpoint = result.current.bindings.lamp?.setpoint;
      assertExists(setpoint);

      await expect(setpoint.applySetpoint("current_a", 3.2)).rejects.toThrow(
        "Setpoint current_a must be between 0 and 3 A",
      );
      expect(lamp.openings[1].sent).toEqual(["\r\n*IDN?\r\n"]);
    });

    it("refuses a declared instrument as a mismatch on a role that names a built-in model", async () => {
      const lamp = declaredPort(LAMP);
      mockOpenSerialPort.mockResolvedValue(lamp.transport);

      const { result } = renderDeclaredRig({
        ...DECLARED_RIG,
        instruments: [
          { role: "dut" },
          { role: "lamp", handshake: "DP832", model: SUPPLY_MODEL },
          { role: "par_ref", handshake: REFERENCE_HANDSHAKE },
        ],
      });
      await act(() => result.current.connectRole("lamp"));

      expect(statusOf(result.current, "lamp")).toMatchObject({
        kind: "mismatch",
        model: LAMP_MODEL,
        declaration: { name: LAMP.name },
      });
      expect(result.current.bindings.lamp).toBeUndefined();
      expect(lamp.transport.isConnected()).toBe(false);
    });

    describe("on a role whose author chose the declaration on the rig stage", () => {
      const OTHER_LAB = {
        organizationId: "1e2d3c4b-5a69-4788-9a0b-1c2d3e4f5a6b",
        organizationName: "Wageningen Plant Lab",
      };
      const REVISION_ONE = { ...LAMP, ...OTHER_LAB };
      // The lab has moved on since the calibration's author picked revision 1.
      const REVISION_TWO = {
        ...LAMP,
        revision: 2,
        setpoints: [{ ...LAMP.setpoints[0], command: "SOUR:CURR {value}" }],
      };

      const NAMED_RIG: CaptureProcedure = {
        ...DECLARED_RIG,
        instruments: [
          { role: "dut" },
          {
            role: "lamp",
            handshake: "DP832",
            declaration: { id: LAMP_DECLARATION.id, revision: 1 },
          },
          { role: "par_ref", handshake: REFERENCE_HANDSHAKE },
        ],
      };

      function renderNamedRig(
        declarations: (typeof LAMP_DECLARATION)[] = [],
        rigDeclarations = [REVISION_ONE],
      ) {
        return renderHook(() =>
          useCalibrationRig(NAMED_RIG, undefined, { declarations, rigDeclarations }),
        );
      }

      it("takes another revision of the named instrument for another rig, and other steps for the same", () => {
        const otherRevision: CaptureProcedure = {
          ...NAMED_RIG,
          instruments: NAMED_RIG.instruments.map((instrument) =>
            instrument.role === "lamp"
              ? { ...instrument, declaration: { id: LAMP_DECLARATION.id, revision: 2 } }
              : instrument,
          ),
        };

        expect(rigSignature(otherRevision)).not.toBe(rigSignature(NAMED_RIG));
        expect(rigSignature({ ...NAMED_RIG, steps: [] })).toBe(rigSignature(NAMED_RIG));
      });

      it("connects another organization's revision the calibration names, and records that revision", async () => {
        const port = declaredPort(LAMP);
        mockOpenSerialPort.mockResolvedValue(port.transport);

        const { result } = renderNamedRig();
        await act(() => result.current.connectRole("lamp"));

        expect(statusOf(result.current, "lamp")).toMatchObject({
          kind: "connected",
          model: LAMP_MODEL,
          declaration: {
            id: LAMP_DECLARATION.id,
            revision: 1,
            name: LAMP.name,
            ...OTHER_LAB,
          },
        });
        expect(result.current.instruments.find(({ role }) => role === "lamp")).toEqual({
          role: "lamp",
          connected: true,
          model: LAMP_MODEL,
          identityLine: `${LAMP.identityText},SN0001,1.0`,
          acceptedByOperator: false,
          declaration: { id: LAMP_DECLARATION.id, revision: 1 },
        });
      });

      it("sends the named revision's commands, not the latest one the operator's lab holds", async () => {
        const port = declaredPort(LAMP);
        mockOpenSerialPort.mockResolvedValue(port.transport);

        const { result } = renderNamedRig([{ ...LAMP_DECLARATION, latestRevision: REVISION_TWO }]);
        await act(() => result.current.connectRole("lamp"));
        const setpoint = result.current.bindings.lamp?.setpoint;
        assertExists(setpoint);
        await act(() => setpoint.applySetpoint("current_a", 1.5));

        expect(port.openings[1].sent).toEqual(["\r\n*IDN?\r\n", "CURR 1.500\r\n"]);
        expect(result.current.instruments.find(({ role }) => role === "lamp")).toMatchObject({
          declaration: { revision: 1 },
        });
      });

      it("sends its setpoints and safe command to its role's port and no other", async () => {
        const lamp = declaredPort(LAMP);
        const reference = referencePort([80]);
        mockOpenSerialPort
          .mockResolvedValueOnce(reference.transport)
          .mockResolvedValueOnce(lamp.transport);

        const { result } = renderNamedRig();
        await act(() => result.current.connectRole("par_ref"));
        const referenceHeard = [...reference.sent];
        await act(() => result.current.connectRole("lamp"));

        const setpoint = result.current.bindings.lamp?.setpoint;
        assertExists(setpoint);
        await act(() => setpoint.applySetpoint("current_a", 1.5));
        await act(() => result.current.rest());

        expect(lamp.openings[1].sent).toEqual(["\r\n*IDN?\r\n", "CURR 1.500\r\n", "OUTP OFF\r\n"]);
        expect(reference.sent).toEqual(referenceHeard);
      });

      it("refuses a built-in instrument as a mismatch, as a role naming a model refuses another", async () => {
        const supply = supplyPort();
        mockOpenSerialPort.mockResolvedValue(supply.transport);

        const { result } = renderNamedRig();
        await act(() => result.current.connectRole("lamp"));

        expect(statusOf(result.current, "lamp")).toMatchObject({
          kind: "mismatch",
          model: SUPPLY_MODEL,
        });
        expect(result.current.bindings.lamp).toBeUndefined();
      });

      it("refuses an instrument that does not answer as the named revision, and names that revision", async () => {
        const port = unknownPort("KEYSIGHT TECHNOLOGIES,E36312A");
        mockOpenSerialPort.mockResolvedValue(port.transport);

        const { result } = renderNamedRig([LAMP_DECLARATION]);
        await act(() => result.current.connectRole("lamp"));

        const lamp = result.current.roles.find(({ role }) => role === "lamp");
        expect(lamp?.status).toEqual({
          kind: "namedUnanswered",
          replies: ["KEYSIGHT TECHNOLOGIES,E36312A"],
        });
        expect(lamp?.named).toEqual({ revision: 1, name: LAMP.name, isLoading: false });
      });

      it("says the named revision is loading while it is read through the calibration", () => {
        const { result } = renderHook(() =>
          useCalibrationRig(NAMED_RIG, undefined, {
            rigDeclarations: [],
            isReadingRigDeclarations: true,
          }),
        );

        expect(result.current.roles.find(({ role }) => role === "lamp")?.named).toEqual({
          revision: 1,
          name: undefined,
          isLoading: true,
        });
      });

      it("connects on Retry, on the same port, once the named revision has loaded", async () => {
        const port = declaredPort(LAMP);
        mockOpenSerialPort.mockResolvedValue(port.transport);
        const notLoaded: (typeof REVISION_ONE)[] = [];

        const { result, rerender } = renderHook(
          ({ rigDeclarations }) =>
            useCalibrationRig(NAMED_RIG, undefined, {
              declarations: [LAMP_DECLARATION],
              rigDeclarations,
            }),
          { initialProps: { rigDeclarations: notLoaded } },
        );
        await act(() => result.current.connectRole("lamp"));
        expect(statusOf(result.current, "lamp")?.kind).toBe("namedUnanswered");

        rerender({ rigDeclarations: [REVISION_ONE] });
        await act(() => result.current.retryRole("lamp"));

        expect(statusOf(result.current, "lamp")).toMatchObject({
          kind: "connected",
          declaration: { id: LAMP_DECLARATION.id, revision: 1 },
        });
        expect(mockOpenSerialPort).toHaveBeenCalledTimes(1);
      });
    });

    it("offers the one saved declaration for a role to edit when its instrument answers something else", async () => {
      const port = unknownPort("KEYSIGHT TECHNOLOGIES,E36312A");
      mockOpenSerialPort.mockResolvedValue(port.transport);

      const { result } = renderDeclaredRig();
      await act(() => result.current.connectRole("lamp"));

      expect(statusOf(result.current, "lamp")).toEqual({
        kind: "declarationsUnanswered",
        declarations: [LAMP_DECLARATION],
        replies: ["KEYSIGHT TECHNOLOGIES,E36312A"],
      });
      expect(port.transport.isConnected()).toBe(false);
    });

    it("connects two instruments of one model, each as the declaration made for it", async () => {
      const declared = (identityText: string) => {
        const declaration = createBenchInstrumentDeclaration();
        return {
          ...declaration,
          latestRevision: {
            ...LAMP,
            declarationId: declaration.id,
            name: identityText,
            identityText,
          },
        };
      };
      const first = declared("RIGOL TECHNOLOGIES,DP832,DP8B123,00.01.14");
      const model = declared("RIGOL TECHNOLOGIES,DP832,");
      const answering = (identityText: string) => declaredPort({ ...LAMP, identityText }).transport;
      const { result, rerender } = renderHook(
        ({ declarations }) => useCalibrationRig(DECLARED_RIG, undefined, { declarations }),
        { initialProps: { declarations: [first] } },
      );

      mockOpenSerialPort.mockResolvedValue(answering("RIGOL TECHNOLOGIES,DP832,DP8B777"));
      await act(() => result.current.connectRole("lamp"));
      expect(statusOf(result.current, "lamp")?.kind).toBe("declarationsUnanswered");

      await act(() => result.current.connectDeclaration("lamp", model));
      expect(statusOf(result.current, "lamp")).toMatchObject({
        kind: "connected",
        declaration: { id: model.id },
      });

      await act(() => result.current.disconnectRole("lamp"));
      rerender({ declarations: [model, first] });
      mockOpenSerialPort.mockResolvedValue(answering(first.latestRevision.identityText));
      await act(() => result.current.connectRole("lamp"));
      expect(statusOf(result.current, "lamp")).toMatchObject({
        kind: "connected",
        declaration: { id: first.id },
      });
    });

    describe("when a second instrument was declared for the role", () => {
      const LOAD_ID = "2c9d1f7a-3b4e-4f6d-8a21-5e7c9b0d1f33";
      const LOAD_DECLARATION = createBenchInstrumentDeclaration({
        id: LOAD_ID,
        latestRevision: {
          ...LAMP,
          declarationId: LOAD_ID,
          name: "Rigol load",
          identityCommand: "ID?",
          baudRate: 19200,
        },
      });

      it("offers each of them to edit when none answered, with everything the port said", async () => {
        const port = unknownPort("KEYSIGHT TECHNOLOGIES,E36312A");
        mockOpenSerialPort.mockResolvedValue(port.transport);

        const { result } = renderHook(() =>
          useCalibrationRig(DECLARED_RIG, undefined, {
            declarations: [LAMP_DECLARATION, LOAD_DECLARATION],
          }),
        );
        await act(() => result.current.connectRole("lamp"));

        expect(statusOf(result.current, "lamp")).toEqual({
          kind: "declarationsUnanswered",
          declarations: [LAMP_DECLARATION, LOAD_DECLARATION],
          replies: ["KEYSIGHT TECHNOLOGIES,E36312A"],
        });
        expect(port.openings.map(({ settings }) => settings.baudRate)).toEqual([
          115200, 9600, 19200,
        ]);
      });

      it("connects the first again once it was edited to how it answers now", async () => {
        const port = declaredPort({ ...LAMP, baudRate: 57600 });
        mockOpenSerialPort.mockResolvedValue(port.transport);
        const edited = (baudRate: BenchInstrumentBaudRate) => ({
          ...LAMP_DECLARATION,
          latestRevision: { ...LAMP, revision: 2, baudRate },
        });
        const { result } = renderHook(() =>
          useCalibrationRig(DECLARED_RIG, undefined, {
            declarations: [LAMP_DECLARATION, LOAD_DECLARATION],
          }),
        );
        await act(() => result.current.connectRole("lamp"));

        const stillWrong = edited(38400);
        await act(() => result.current.connectDeclaration("lamp", stillWrong));
        expect(statusOf(result.current, "lamp")).toMatchObject({
          kind: "declarationsUnanswered",
          declarations: [stillWrong, LOAD_DECLARATION],
        });

        await act(() => result.current.connectDeclaration("lamp", edited(57600)));
        expect(statusOf(result.current, "lamp")).toMatchObject({
          kind: "connected",
          declaration: { id: LAMP_DECLARATION.id, revision: 2 },
        });
        expect(mockOpenSerialPort).toHaveBeenCalledOnce();
      });
    });

    it("leaves a declaration out of a role whose handshake its identity text does not carry", async () => {
      const lamp = declaredPort(LAMP);
      mockOpenSerialPort.mockResolvedValue(lamp.transport);

      const { result } = renderHook(() =>
        useCalibrationRig(PROCEDURE, undefined, { declarations: [LAMP_DECLARATION] }),
      );
      await act(() => result.current.connectRole("lamp"));

      expect(statusOf(result.current, "lamp")?.kind).toBe("unrecognised");
      expect(lamp.openings).toHaveLength(1);
      expect(lamp.sent).not.toContain("\r\n*IDN?\r\n");
    });

    it("sends the dialog's identity command to the unrecognised role's port only, at its settings", async () => {
      const lamp = declaredPort(LAMP);
      const reference = referencePort([80]);
      mockOpenSerialPort
        .mockResolvedValueOnce(reference.transport)
        .mockResolvedValueOnce(lamp.transport);

      const { result } = renderHook(() => useCalibrationRig(DECLARED_RIG, undefined));
      await act(() => result.current.connectRole("par_ref"));
      const referenceHeard = [...reference.sent];
      await act(() => result.current.connectRole("lamp"));
      expect(statusOf(result.current, "lamp")?.kind).toBe("unrecognised");

      let lines: string[] = [];
      await act(async () => {
        lines = await result.current.askRole("lamp", {
          command: "*IDN?",
          baudRate: 9600,
          lineEnding: "crlf",
        });
      });

      expect(lines).toEqual([`${LAMP.identityText},SN0001,1.0`]);
      expect(lamp.openings.at(-1)).toEqual({
        settings: { baudRate: 9600, dataBits: 8, stopBits: 1, parity: "none" },
        sent: ["\r\n*IDN?\r\n"],
      });
      expect(lamp.transport.isConnected()).toBe(false);
      expect(reference.sent).toEqual(referenceHeard);
    });

    it("connects a declaration saved from the dialog to the port it was declared from", async () => {
      const lamp = declaredPort(LAMP);
      mockOpenSerialPort.mockResolvedValue(lamp.transport);

      const { result } = renderHook(() => useCalibrationRig(DECLARED_RIG, undefined));
      await act(() => result.current.connectRole("lamp"));
      await act(() => result.current.connectDeclaration("lamp", LAMP_DECLARATION));

      expect(mockOpenSerialPort).toHaveBeenCalledOnce();
      expect(statusOf(result.current, "lamp")).toMatchObject({
        kind: "connected",
        model: LAMP_MODEL,
        declaration: { name: LAMP.name, organizationId: LAMP_DECLARATION.organizationId },
      });
      expect(result.current.bindings.lamp?.setpoint).toBeDefined();
    });

    it("says a saved declaration did not answer as declared, with what it answered, and keeps the port to retry", async () => {
      const lamp = declaredPort(LAMP);
      mockOpenSerialPort.mockResolvedValue(lamp.transport);
      const wrongRate = createBenchInstrumentDeclaration({
        id: LAMP_DECLARATION.id,
        latestRevision: { ...LAMP, baudRate: 19200 },
      });
      const revised = createBenchInstrumentDeclaration({
        id: LAMP_DECLARATION.id,
        latestRevision: { ...LAMP, revision: 2 },
      });

      const { result } = renderHook(() => useCalibrationRig(DECLARED_RIG, undefined));
      await act(() => result.current.connectRole("lamp"));
      await act(() => result.current.connectDeclaration("lamp", wrongRate));

      expect(statusOf(result.current, "lamp")).toEqual({
        kind: "declarationsUnanswered",
        declarations: [wrongRate],
        replies: ["ERR"],
      });
      expect(lamp.transport.isConnected()).toBe(false);

      await act(() => result.current.connectDeclaration("lamp", revised));

      expect(mockOpenSerialPort).toHaveBeenCalledOnce();
      expect(statusOf(result.current, "lamp")).toMatchObject({
        kind: "connected",
        model: LAMP_MODEL,
      });
    });

    it("connects a declaration saved from the dialog again when the wizard is opened afresh", async () => {
      const firstPort = declaredPort(LAMP);
      mockOpenSerialPort.mockResolvedValue(firstPort.transport);

      const first = renderHook(() => useCalibrationRig(DECLARED_RIG, undefined));
      await act(() => first.result.current.connectRole("lamp"));
      await act(() => first.result.current.connectDeclaration("lamp", LAMP_DECLARATION));
      expect(statusOf(first.result.current, "lamp")?.kind).toBe("connected");
      first.unmount();

      const secondPort = declaredPort(LAMP);
      mockOpenSerialPort.mockResolvedValue(secondPort.transport);

      const { result } = renderDeclaredRig();
      await act(() => result.current.connectRole("lamp"));

      expect(statusOf(result.current, "lamp")).toMatchObject({
        kind: "connected",
        model: LAMP_MODEL,
        declaration: { name: LAMP.name },
      });
    });

    it("refuses a saved declaration whose identity text does not carry the role's handshake, as a later Connect would", async () => {
      const lamp = declaredPort(LAMP);
      mockOpenSerialPort.mockResolvedValue(lamp.transport);
      // The reply carries the unit's serial, but the identity text the lab saved does not.
      const bySerial: CaptureProcedure = {
        ...DECLARED_RIG,
        instruments: [
          { role: "dut" },
          { role: "lamp", handshake: "SN0001" },
          { role: "par_ref", handshake: REFERENCE_HANDSHAKE },
        ],
      };

      const { result } = renderHook(() => useCalibrationRig(bySerial, undefined));
      await act(() => result.current.connectRole("lamp"));
      await act(() => result.current.connectDeclaration("lamp", LAMP_DECLARATION));

      expect(statusOf(result.current, "lamp")?.kind).not.toBe("connected");
      expect(result.current.bindings.lamp).toBeUndefined();
      expect(lamp.sent).not.toContain("\r\n*IDN?\r\n");
    });
  });
});
