import type { BenchFlashFamily } from "@/util/firmware-family";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ITransportAdapter } from "@repo/iot";
import type { SerialPort } from "@repo/iot/transport/web";

import { WebSerialAccess } from "./web-serial-access";

/** What the unit on the port answers a line with; it refuses any other. */
const unit = vi.hoisted(() => ({ replies: new Map<string, string>() }));

vi.mock("@repo/iot/transport/web", () => ({
  WebSerialAdapter: {
    connect: (): Promise<ITransportAdapter> => {
      const listeners: ((data: string) => void)[] = [];
      return Promise.resolve({
        isConnected: () => true,
        send: (data) => {
          const reply = unit.replies.get(data.trim()) ?? "error:unknown_command\r\n";
          queueMicrotask(() => {
            for (const listener of listeners) listener(reply);
          });
          return Promise.resolve();
        },
        onDataReceived: (listener) => {
          listeners.push(listener);
        },
        onStatusChanged: () => undefined,
        disconnect: () => Promise.resolve(),
      });
    },
  },
}));

const PORT: SerialPort = {
  readable: null,
  writable: null,
  open: () => Promise.resolve(),
  close: () => Promise.resolve(),
  getInfo: () => ({}),
  setSignals: () => Promise.resolve(),
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
};

async function versionRead(family: BenchFlashFamily) {
  const access = new WebSerialAccess(family);
  vi.spyOn(access, "pause").mockResolvedValue(undefined);
  return (await access.read(PORT))?.version;
}

beforeEach(() => {
  unit.replies.clear();
});

describe("WebSerialAccess", () => {
  it("reads the whole version an Ambit printed, so a developer build is not its release", async () => {
    unit.replies.set("hello", "NEW AmbitV003 Ready FW:1.4.0-2-gabc123-dirty\r\n");

    expect(await versionRead("ambit")).toBe("1.4.0-2-gabc123-dirty");
  });

  it("reads the version a MiniPAR names in its hello", async () => {
    unit.replies.set("hello", "MiniPAR,1.1,1.7.1\r\n");

    expect(await versionRead("minipar")).toBe("1.7.1");
  });

  it("names no version for a unit of another family", async () => {
    unit.replies.set("hello", "MiniPAR,1.1,1.7.1\r\n");

    expect(await versionRead("ambit")).toBeUndefined();
  });
});
