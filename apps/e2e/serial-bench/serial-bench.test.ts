import { describe, expect, it } from "vitest";

import { SerialBench } from "./serial-bench.ts";
import type { SimulatedUnit } from "./serial-bench.ts";
import { createSerialStandIn } from "./serial-stand-in.ts";
import type { SerialStandIn, SimulatedPort } from "./serial-stand-in.ts";

const SHOUTER: SimulatedUnit = {
  id: "shouter",
  receive: (text) => [{ afterMs: 0, text: text.toUpperCase() }],
};

/** A bench wired to a stand-in, whose first `failingDeliveries` deliveries reject as a navigating page does. */
function wiredBench(failingDeliveries = 0) {
  let failuresLeft = failingDeliveries;
  const bench = new SerialBench({
    deliver: (portId, chunk) => {
      if (failuresLeft > 0) {
        failuresLeft -= 1;
        return Promise.reject(new Error("Execution context was destroyed"));
      }
      standIn.deliver(portId, chunk);
      return Promise.resolve();
    },
    unplug: (portId) => {
      standIn.unplug(portId);
      return Promise.resolve();
    },
  });
  const standIn: SerialStandIn = createSerialStandIn({
    requestPort: () => Promise.resolve(bench.requestPort()),
    open: (portId) => {
      bench.open(portId);
      return Promise.resolve();
    },
    write: (portId, text) => {
      bench.write(portId, text);
      return Promise.resolve();
    },
  });
  bench.plug(SHOUTER);
  return { bench, serial: standIn.serial };
}

async function readUntil(port: SimulatedPort, expected: string): Promise<string[]> {
  if (port.readable === null) {
    throw new Error("The port is not open");
  }

  const reader = port.readable.getReader();
  const decoder = new TextDecoder();
  const chunks: string[] = [];
  while (chunks.join("") !== expected) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }
    chunks.push(decoder.decode(value, { stream: true }));
  }
  reader.releaseLock();
  return chunks;
}

async function write(port: SimulatedPort, text: string): Promise<void> {
  if (port.writable === null) {
    throw new Error("The port is not open");
  }

  const writer = port.writable.getWriter();
  await writer.write(new TextEncoder().encode(text));
  writer.releaseLock();
}

describe("the simulated serial ports", () => {
  it("rejects a port request with NotFoundError when the spec chose no unit", async () => {
    const { serial } = wiredBench();

    await expect(serial.requestPort()).rejects.toMatchObject({ name: "NotFoundError" });
  });

  it("answers one port request per choice", async () => {
    const { bench, serial } = wiredBench();
    bench.choose("shouter");

    await serial.requestPort();

    await expect(serial.requestPort()).rejects.toMatchObject({ name: "NotFoundError" });
  });

  it("refuses to choose a unit that is not plugged in", () => {
    const { bench } = wiredBench();

    expect(() => bench.choose("nobody")).toThrow(/nobody/);
  });

  it("refuses a second open with a message the app reads as a busy port", async () => {
    const { bench, serial } = wiredBench();
    bench.choose("shouter");
    const port = await serial.requestPort();
    await port.open({ baudRate: 115200 });

    await expect(port.open({ baudRate: 115200 })).rejects.toThrow(/open/);
  });

  it("gives a unit's own USB ids, or the ESP32's for a unit that names none", async () => {
    const { bench, serial } = wiredBench();
    const ids = { usbVendorId: 0x1a86, usbProductId: 0x55d4 };
    bench.plug({ id: "bridged", portIds: ids, receive: () => [] });

    bench.choose("shouter");
    const native = await serial.requestPort();
    bench.choose("bridged");
    const bridged = await serial.requestPort();

    expect(native.getInfo()).toEqual({ usbVendorId: 0x303a, usbProductId: 0x1001 });
    expect(bridged.getInfo()).toEqual(ids);
  });

  it("delivers what a unit prints each time its port opens", async () => {
    const { bench, serial } = wiredBench();
    const starter: SimulatedUnit = {
      id: "starter",
      open: () => [{ afterMs: 0, text: "BOOT\n" }],
      receive: () => [],
    };
    bench.plug(starter);
    bench.choose("starter");
    const port = await serial.requestPort();

    await port.open({ baudRate: 115200 });
    const first = await readUntil(port, "BOOT\n");
    await port.close();
    await port.open({ baudRate: 115200 });
    const second = await readUntil(port, "BOOT\n");

    expect([first.join(""), second.join("")]).toEqual(["BOOT\n", "BOOT\n"]);
  });

  it("replies in more than one chunk and never inside the write", async () => {
    const { bench, serial } = wiredBench();
    bench.choose("shouter");
    const port = await serial.requestPort();
    await port.open({ baudRate: 115200 });

    await write(port, "hello there\n");
    const answeredDuringWrite = bench.answered("shouter");
    const chunks = await readUntil(port, "HELLO THERE\n");

    expect(answeredDuringWrite).toBe("");
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.join("")).toBe("HELLO THERE\n");
  });

  it("records the bytes that went each way", async () => {
    const { bench, serial } = wiredBench();
    bench.choose("shouter");
    const port = await serial.requestPort();
    await port.open({ baudRate: 115200 });

    await write(port, "par\n");
    await readUntil(port, "PAR\n");

    expect(bench.written("shouter")).toBe("par\n");
    expect(bench.answered("shouter")).toBe("PAR\n");
  });

  it("records a reply that never reached the page and still delivers the next one", async () => {
    const { bench, serial } = wiredBench(1);
    bench.choose("shouter");
    const port = await serial.requestPort();
    await port.open({ baudRate: 115200 });

    await write(port, "lost\n");
    await write(port, "par\n");
    const chunks = await readUntil(port, "PAR\n");

    expect(chunks.join("")).toBe("PAR\n");
    expect(bench.failedDeliveries).toEqual(["shouter: Execution context was destroyed"]);
  });

  it("carries bytes above 127 both ways as they were written, one character per byte", async () => {
    const { bench, serial } = wiredBench();
    bench.plug({
      id: "framer",
      receive: (bytes) => [{ afterMs: 0, text: `\xa1${bytes}\xf0` }],
    });
    bench.choose("framer");
    const port = await serial.requestPort();
    await port.open({ baudRate: 115200 });
    if (port.readable === null || port.writable === null) {
      throw new Error("The port is not open");
    }

    const writer = port.writable.getWriter();
    await writer.write(Uint8Array.of(0xa0, 0x23, 0, 0, 0, 0, 0, 0, 0xff));
    writer.releaseLock();
    const reader = port.readable.getReader();
    const received: number[] = [];
    while (received.length < 11) {
      const { value } = await reader.read();
      received.push(...(value ?? []));
    }

    expect(bench.written("framer")).toBe("\xa0\x23\0\0\0\0\0\0\xff");
    expect(received).toEqual([0xa1, 0xa0, 0x23, 0, 0, 0, 0, 0, 0, 0xff, 0xf0]);
  });

  it("keeps the reason a unit could not answer, and still throws it", () => {
    const { bench } = wiredBench();
    bench.plug({
      id: "mute",
      receive: () => {
        throw new Error("The simulated mute does not answer this yet");
      },
    });

    expect(() => bench.write("mute", "par\n")).toThrow(/does not answer/);
    expect(bench.unitErrors).toEqual(["mute: The simulated mute does not answer this yet"]);
  });

  it("unplugging fires disconnect at the port and fails its reader", async () => {
    const { bench, serial } = wiredBench();
    bench.choose("shouter");
    const port = await serial.requestPort();
    await port.open({ baudRate: 115200 });
    const targets: (EventTarget | null)[] = [];
    serial.addEventListener("disconnect", (event) => targets.push(event.target));
    if (port.readable === null) {
      throw new Error("The port is not open");
    }
    const pending = port.readable.getReader().read();

    await bench.unplug("shouter");

    expect(targets).toEqual([port]);
    await expect(pending).rejects.toMatchObject({ name: "NetworkError" });
    expect(await serial.getPorts()).toEqual([]);
  });

  it("fails a write to an unplugged unit, as a lost device does", async () => {
    const { bench, serial } = wiredBench();
    bench.choose("shouter");
    const port = await serial.requestPort();
    await port.open({ baudRate: 115200 });
    await bench.unplug("shouter");

    await expect(write(port, "par\n")).rejects.toMatchObject({ name: "NetworkError" });
    expect(bench.traffic("shouter")).toEqual([]);
  });
});
