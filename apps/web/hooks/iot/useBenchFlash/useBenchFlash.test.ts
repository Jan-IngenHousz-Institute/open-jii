import { stubBlobReading } from "@/test/blob-reading";
import { server } from "@/test/msw/server";
import { act, renderHook } from "@/test/test-utils";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";

import { useBenchFlash } from "./useBenchFlash";
import type { BenchFlashRequest } from "./useBenchFlash";

const AMBYTE_FROM_GITHUB: BenchFlashRequest = {
  family: "ambyte",
  release: { kind: "github", version: "v2.25.1", assetNames: ["ambyte-iot-v2.25.1.zip"] },
  extras: {},
  entry: "usb-jtag-serial",
  exit: "watchdog",
};

function stubSerial(requestPort: () => Promise<unknown>) {
  vi.stubGlobal("navigator", { ...navigator, serial: { requestPort, getPorts: vi.fn() } });
}

let restoreBlobReading: () => void;

beforeAll(() => {
  restoreBlobReading = stubBlobReading();
});

afterAll(() => {
  restoreBlobReading();
});

describe("useBenchFlash", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("asks for the port before it downloads the release", async () => {
    const spy = server.mount(contract.iot.downloadIotFirmwareAsset, { status: 404 });
    stubSerial(() => Promise.reject(new Error("No port selected by the user.")));
    const { result } = renderHook(() => useBenchFlash());

    await act(() => result.current.flash(AMBYTE_FROM_GITHUB));

    expect(result.current.stage).toBe("failed");
    expect(result.current.error).toBe("No port selected by the user.");
    expect(spy.called).toBe(false);
  });

  it("refuses an upload that misses a region before it opens a session", async () => {
    const port = { getInfo: vi.fn(), open: vi.fn() };
    stubSerial(() => Promise.resolve(port));
    const { result } = renderHook(() => useBenchFlash());

    await act(() =>
      result.current.flash({
        family: "minipar",
        release: {
          kind: "uploads",
          uploads: { 0x0: new File([new Uint8Array([0xe9, 0, 0, 0])], "bootloader.bin") },
        },
        extras: {},
        entry: "usb-jtag-serial",
        exit: "rts-pulse",
      }),
    );

    expect(result.current.stage).toBe("failed");
    expect(result.current.error).toBe("minipar needs partition-table at 0x8000, app at 0x10000");
    expect(port.open).not.toHaveBeenCalled();
  });

  it("says so when the browser has no Web Serial", async () => {
    vi.stubGlobal("navigator", { ...navigator, serial: undefined });
    const { result } = renderHook(() => useBenchFlash());

    await act(() => result.current.flash(AMBYTE_FROM_GITHUB));

    expect(result.current.error).toBe("This browser offers no Web Serial port");
  });
});
