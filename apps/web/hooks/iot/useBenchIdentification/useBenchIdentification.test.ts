import { BenchFlashSession } from "@/hooks/iot/useBenchFlash/bench-flash-session";
import type { FamilyAnswer } from "@/hooks/iot/useBenchFlash/web-serial-access";
import type { FakeAmbitBootloader } from "@/test/fake-ambit-bootloader";
import { act, renderHook, waitFor } from "@/test/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BootloaderUnit } from "@repo/iot";
import type { SerialPort } from "@repo/iot/transport/web";

import { useBenchIdentification } from "./useBenchIdentification";

const bench = vi.hoisted(() => {
  const state: {
    sessions: FakeAmbitBootloader[];
    unit: BootloaderUnit;
    /** An answer the bootloader holds back, for as long as the test likes. */
    pending?: Promise<BootloaderUnit>;
    /** What the unit's app says of itself, or why its port did not open. */
    hello: FamilyAnswer;
    /** Every port asked for a hello. */
    asked: SerialPort[];
  } = {
    sessions: [],
    unit: { chip: "ESP32-C3", mac: "94:a9:90:1c:2b:3d" },
    hello: { kind: "asked" },
    asked: [],
  };
  return state;
});

/** The unit's ROM bootloader, one fake session per connection. */
vi.mock("@repo/iot/flash/web/esptool-bootloader", async () => {
  const { FakeAmbitBootloader } = await import("@/test/fake-ambit-bootloader");

  return {
    EsptoolBootloader: class extends FakeAmbitBootloader {
      constructor() {
        super(new Uint8Array());
        this.unit = { ...bench.unit };
        bench.sessions.push(this);
      }

      identify(): Promise<BootloaderUnit> {
        const pending = bench.pending;
        return pending === undefined ? super.identify() : super.identify().then(() => pending);
      }
    },
  };
});

vi.mock("@/hooks/iot/useBenchFlash/web-serial-access", () => ({
  WebSerialAccess: class {
    static askFamily(port: SerialPort) {
      bench.asked.push(port);
      return Promise.resolve(bench.hello);
    }
    static async grantedPorts() {
      return (await navigator.serial?.getPorts()) ?? [];
    }
  },
}));

const port: SerialPort = {
  readable: null,
  writable: null,
  open: () => Promise.resolve(),
  close: () => Promise.resolve(),
  getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
  setSignals: () => Promise.resolve(),
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
};

function stubSerial(requestPort: () => Promise<unknown>, granted: SerialPort[] = []) {
  vi.stubGlobal("navigator", {
    ...navigator,
    serial: { requestPort, getPorts: () => Promise.resolve(granted) },
  });
}

beforeEach(() => {
  bench.sessions.length = 0;
  bench.unit = { chip: "ESP32-C3", mac: "94:a9:90:1c:2b:3d" };
  bench.pending = undefined;
  bench.hello = { kind: "asked" };
  bench.asked.length = 0;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useBenchIdentification", () => {
  it("identifies the unit on the chosen port and keeps the port, with the ports granted before its reset", async () => {
    stubSerial(() => Promise.resolve(port), [port]);
    const { result } = renderHook(() => useBenchIdentification("ambit"));

    await act(() => result.current.identify());

    expect(result.current.state).toEqual({
      kind: "identified",
      port: { port, mac: "94:a9:90:1c:2b:3d", grantedBefore: [port] },
    });
    expect(bench.sessions.map((session) => session.calls)).toEqual([
      ["identify", "leave", "close"],
    ]);
  });

  it("leaves everything as it was when the chooser is closed", async () => {
    stubSerial(() => Promise.reject(new Error("No port selected by the user.")));
    const { result } = renderHook(() => useBenchIdentification("ambit"));

    await act(() => result.current.identify());

    expect(result.current.state).toEqual({ kind: "idle" });
    expect(result.current.isChoosingPort).toBe(false);
    expect(bench.sessions).toEqual([]);
  });

  it("refuses a chip that is not the family's", async () => {
    bench.unit = { chip: "ESP32-S3", mac: "dc:da:0c:11:22:33" };
    stubSerial(() => Promise.resolve(port));
    const { result } = renderHook(() => useBenchIdentification("ambit"));

    await act(() => result.current.identify());

    expect(result.current.state).toEqual({
      kind: "refused",
      refusal: { code: "WRONG_CHIP", values: { expected: "ESP32-C3", reported: "ESP32-S3" } },
    });
  });

  it("still resets the unit out and closes the port when it goes while the unit is asked", async () => {
    let answer: (unit: BootloaderUnit) => void = () => undefined;
    bench.pending = new Promise((resolve) => {
      answer = resolve;
    });
    stubSerial(() => Promise.resolve(port));
    const { result, unmount } = renderHook(() => useBenchIdentification("ambit"));

    let identifying: Promise<void> = Promise.resolve();
    act(() => {
      identifying = result.current.identify();
    });
    await waitFor(() => expect(bench.sessions[0]?.calls).toEqual(["identify"]));

    unmount();
    answer(bench.unit);
    await identifying;

    expect(bench.sessions.map((session) => session.calls)).toEqual([
      ["identify", "leave", "close"],
    ]);
    expect(bench.sessions[0]?.hasWritten).toBe(false);
  });

  it("never opens a port a flash still runs on, and keeps the unit it had", async () => {
    const flashing = { ...port };
    const isRunningOn = vi
      .spyOn(BenchFlashSession, "isRunningOn")
      .mockImplementation((candidate) => candidate === flashing);
    stubSerial(() => Promise.resolve(flashing));
    const { result } = renderHook(() => useBenchIdentification("ambit"));

    await act(() => result.current.identify());
    expect(result.current.state).toEqual({ kind: "portFlashing" });

    const kept = { port: { port, mac: "94:a9:90:1c:2b:3d", grantedBefore: [port] } };
    await act(() => result.current.identifyKeeping(kept));
    expect(result.current.state).toEqual({
      kind: "identified",
      ...kept,
      next: { kind: "portFlashing" },
    });
    expect(bench.sessions).toEqual([]);

    isRunningOn.mockRestore();
  });

  it("goes on to the bootloader for a unit that names the chosen family", async () => {
    bench.hello = { kind: "asked", family: "ambit" };
    stubSerial(() => Promise.resolve(port), [port]);
    const { result } = renderHook(() => useBenchIdentification("ambit"));

    await act(() => result.current.identify());

    expect(result.current.state.kind).toBe("identified");
    expect(bench.asked).toEqual([port]);
  });

  it("leaves a unit that names another family out of its bootloader", async () => {
    bench.hello = { kind: "asked", family: "minipar" };
    stubSerial(() => Promise.resolve(port));
    const { result } = renderHook(() => useBenchIdentification("ambit"));

    await act(() => result.current.identify());

    expect(result.current.state).toEqual({ kind: "otherFamily", named: "minipar", port });
    expect(bench.sessions).toEqual([]);
  });

  it.each(["portInUse", "openFailed"] as const)(
    "says why a port did not open: %s",
    async (reason) => {
      bench.hello = { kind: "notOpened", reason };
      stubSerial(() => Promise.resolve(port));
      const { result } = renderHook(() => useBenchIdentification("ambit"));

      await act(() => result.current.identify());

      expect(result.current.state).toEqual({ kind: "portNotOpened", reason });
      expect(bench.sessions).toEqual([]);
    },
  );

  it("reads a handed port once, without the chooser or another hello", async () => {
    const requestPort = vi.fn(() => Promise.resolve(port));
    stubSerial(requestPort, [port]);

    const { result } = renderHook(() => useBenchIdentification("minipar", port), {
      reactStrictMode: true,
    });

    expect(result.current.state).toEqual({ kind: "identifying" });
    await waitFor(() => expect(result.current.state.kind).toBe("identified"));
    expect(bench.sessions).toHaveLength(1);
    expect(bench.asked).toEqual([]);
    expect(requestPort).not.toHaveBeenCalled();
  });
});
