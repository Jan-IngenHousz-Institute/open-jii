import { describe, expect, it } from "vitest";

import type { ITransportAdapter } from "@repo/iot";
import type { SerialPort } from "@repo/iot/transport/web";

import { SerialUnitRestart } from "./serial-unit-restart";
import type { PortReturnRoute, SerialAccess, UnitReply } from "./serial-unit-restart";

const port = (usbProductId = 0x1001): SerialPort => ({
  readable: null,
  writable: null,
  open: () => Promise.resolve(),
  close: () => Promise.resolve(),
  getInfo: () => ({ usbVendorId: 0x303a, usbProductId }),
  setSignals: () => Promise.resolve(),
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
});

const adapter = (): ITransportAdapter => ({
  isConnected: () => true,
  send: () => Promise.resolve(),
  onDataReceived: () => undefined,
  onStatusChanged: () => undefined,
  disconnect: () => Promise.resolve(),
});

interface FakeSerial {
  opens: Set<SerialPort>;
  granted: SerialPort[];
  replies: UnitReply[];
}

/** A clock that moves only when the restart check pauses. */
function fakeAccess({ opens, granted, replies }: FakeSerial): SerialAccess {
  let clock = 0;

  return {
    connect: (candidate) =>
      opens.has(candidate) ? Promise.resolve(adapter()) : Promise.reject(new Error("closed")),
    grantedPorts: () => Promise.resolve(granted),
    identify: () => Promise.resolve(replies.shift() ?? { printed: "" }),
    pause: (ms) => {
      clock += ms;
      return Promise.resolve();
    },
    now: () => clock,
  };
}

function check(flashed: SerialPort, serial: FakeSerial) {
  const routes: PortReturnRoute[] = [];
  const restart = new SerialUnitRestart(flashed, (route) => routes.push(route), fakeAccess(serial));
  return { restart, routes };
}

describe("SerialUnitRestart", () => {
  it("asks the unit on the same port again until it reports a version", async () => {
    const flashed = port();
    const { restart, routes } = check(flashed, {
      opens: new Set([flashed]),
      granted: [],
      replies: [{ printed: "ESP-ROM:esp32c3" }, { version: "1.4.0", printed: "Ready FW:1.4.0" }],
    });

    const report = await restart.awaitReport(60_000);

    expect(report).toEqual({ version: "1.4.0", printed: "Ready FW:1.4.0" });
    expect(routes).toEqual(["same-port", "same-port"]);
  });

  it("takes the one other granted port with the same USB ids", async () => {
    const flashed = port();
    const returned = port();
    const { restart, routes } = check(flashed, {
      opens: new Set([returned]),
      granted: [flashed, returned, port(0x7523)],
      replies: [{ version: "1.4.0", printed: "" }],
    });

    await restart.awaitReport(60_000);

    expect(routes).toEqual(["granted-port"]);
  });

  it("takes the port a person chose again", async () => {
    const chosen = port();
    const { restart, routes } = check(port(), {
      opens: new Set([chosen]),
      granted: [],
      replies: [{ version: "1.4.0", printed: "" }],
    });

    restart.offer(chosen);

    expect((await restart.awaitReport(60_000)).version).toBe("1.4.0");
    expect(routes).toEqual(["choose-again"]);
  });

  it("gives up at the deadline with what the unit printed last", async () => {
    const flashed = port();
    const { restart, routes } = check(flashed, {
      opens: new Set([flashed]),
      granted: [],
      replies: [{ printed: "waiting for download" }],
    });

    const report = await restart.awaitReport(10_000);

    expect(report).toEqual({ printed: "waiting for download" });
    expect(routes.length).toBe(5);
  });

  it("keeps saying the port must be chosen again while none comes back", async () => {
    const { restart, routes } = check(port(), { opens: new Set(), granted: [], replies: [] });

    expect(await restart.awaitReport(4_000)).toEqual({ printed: "" });
    expect(routes).toEqual(["choose-again", "choose-again"]);
  });
});
