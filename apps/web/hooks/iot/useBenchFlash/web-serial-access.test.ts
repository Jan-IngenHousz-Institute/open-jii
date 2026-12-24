import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SerialPort } from "@repo/iot/transport/web";

import { WebSerialAccess } from "./web-serial-access";

const PROMPT = "ambyte> ";
const IDENTITY = JSON.stringify({
  mac: "94:A9:90:1C:2B:3D",
  thing_name: "ambyte_bench_1",
  fw: "2.3.0",
  contract: 1,
  capabilities: ["identity"],
  schedule: { source: "NONE", sha256: null, workbookVersionId: null, script_version: null },
});

interface AmbyteStart {
  /** When its log starts after the port opens; never for a unit still in its downloader. */
  logAtMs?: number;
  /** When its console takes a line. */
  consoleAtMs?: number;
  /** When its cable is pulled. */
  goneAtMs?: number;
}

/** An Ambyte on a port, starting as told from the moment the port opens. */
function ambyteOnPort({ logAtMs, consoleAtMs = Infinity, goneAtMs }: AmbyteStart) {
  const count = { opens: 0, closes: 0 };

  const port: SerialPort = {
    readable: null,
    writable: null,
    open: () => {
      count.opens += 1;
      const openedAt = Date.now();
      const isGone = () => goneAtMs !== undefined && Date.now() - openedAt >= goneAtMs;
      const toPage = new TransformStream<Uint8Array, Uint8Array>();
      const unit = toPage.writable.getWriter();
      const print = (text: string) => void unit.write(new TextEncoder().encode(text));

      if (logAtMs !== undefined) {
        setTimeout(() => print("I (312) boot: ESP-IDF\r\n"), logAtMs);
      }
      if (goneAtMs !== undefined) {
        setTimeout(() => {
          port.readable = null;
          void unit.abort(new Error("The device has been lost.")).catch(() => undefined);
        }, goneAtMs);
      }

      port.readable = toPage.readable;
      port.writable = new WritableStream<Uint8Array>({
        write: (chunk) => {
          if (isGone()) {
            throw new Error("The device has been lost.");
          }

          const isListening = Date.now() - openedAt >= consoleAtMs;
          if (!isListening) {
            return;
          }

          const line = new TextDecoder().decode(chunk).trim();
          print(`${line}\r\n${line === "identity" ? `${IDENTITY}\r\n` : ""}${PROMPT}`);
        },
      });
      return Promise.resolve();
    },
    close: () => {
      count.closes += 1;
      return Promise.resolve();
    },
    getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
    setSignals: () => Promise.resolve(),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };

  return { port, count };
}

/** What the page reads from the port, with the time it took. */
async function read(port: SerialPort) {
  const startedAt = Date.now();
  const settled = new WebSerialAccess("ambyte")
    .read(port)
    .then((reply) => ({ reply, seconds: (Date.now() - startedAt) / 1000 }));
  await vi.advanceTimersByTimeAsync(120_000);

  return settled;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("WebSerialAccess on an Ambyte", () => {
  it("says a unit that printed nothing for ten seconds is silent, and closes its port", async () => {
    const { port, count } = ambyteOnPort({});

    const { reply, seconds } = await read(port);

    expect(reply).toEqual({ printed: "", isSilent: true });
    expect(seconds).toBeLessThan(12);
    expect(count).toEqual({ opens: 1, closes: 1 });
  });

  it("gives a unit that prints its log the whole start of its console", async () => {
    const { port, count } = ambyteOnPort({ logAtMs: 3_000, consoleAtMs: 30_000 });

    const { reply } = await read(port);

    expect(reply).toMatchObject({ version: "2.3.0", identity: { thingName: "ambyte_bench_1" } });
    expect(count).toEqual({ opens: 1, closes: 1 });
  });

  it("takes a port that went while it listened for gone, not for a silent unit", async () => {
    const { port } = ambyteOnPort({ goneAtMs: 5_000 });

    const { reply } = await read(port);

    expect(reply).toBeUndefined();
  });
});
