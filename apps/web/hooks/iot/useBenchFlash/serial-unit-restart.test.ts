import { describe, expect, it } from "vitest";

import type { SerialPort } from "@repo/iot/transport/web";

import { SerialUnitRestart } from "./serial-unit-restart";
import type { PortReturnRoute } from "./serial-unit-restart";
import type { SerialAccess, UnitReply } from "./web-serial-access";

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

interface FakeSerial {
  opens: Set<SerialPort>;
  /** When the ports in `opens` are back on the bus. */
  backAt?: number;
  granted: SerialPort[];
  replies: UnitReply[];
  asked?: SerialPort[];
}

/** A clock that moves only when the restart check pauses. */
function fakeAccess({ opens, backAt = 0, granted, replies, asked = [] }: FakeSerial): SerialAccess {
  let clock = 0;

  return {
    read: (candidate) => {
      const isBack = clock >= backAt && opens.has(candidate);
      if (isBack) {
        asked.push(candidate);
      }
      return Promise.resolve(isBack ? (replies.shift() ?? { printed: "" }) : undefined);
    },
    grantedPorts: () => Promise.resolve(granted),
    pause: (ms) => {
      clock += ms;
      return Promise.resolve();
    },
    now: () => clock,
  };
}

function check(flashed: SerialPort, serial: FakeSerial, grantedBefore = [flashed]) {
  const routes: PortReturnRoute[] = [];
  const restart = new SerialUnitRestart(
    flashed,
    grantedBefore,
    (route) => routes.push(route),
    fakeAccess(serial),
  );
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

  it("takes the one port granted since the reset with the same USB ids", async () => {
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

  it("never asks another Ambit on the bench that was granted before the reset", async () => {
    const flashed = port();
    const other = port();
    const asked: SerialPort[] = [];
    const { restart, routes } = check(
      flashed,
      {
        opens: new Set([other]),
        granted: [other],
        replies: [{ version: "1.4.0", printed: "Ready FW:1.4.0" }],
        asked,
      },
      [flashed, other],
    );

    expect(await restart.awaitReport(6_000)).toEqual({ printed: "" });
    expect(asked).toEqual([]);
    expect(routes).toEqual(["choose-again", "choose-again"]);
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
    expect(routes.length).toBe(4);
  });

  it("keeps saying the port must be chosen again while none comes back", async () => {
    const { restart, routes } = check(port(), { opens: new Set(), granted: [], replies: [] });

    expect(await restart.awaitReport(6_000)).toEqual({ printed: "" });
    expect(routes).toEqual(["choose-again", "choose-again"]);
  });

  it("lets the unit boot before it first reopens the port, so a normal restart never asks for it", async () => {
    const flashed = port();
    const { restart, routes } = check(flashed, {
      opens: new Set([flashed]),
      backAt: 2_000,
      granted: [],
      replies: [{ version: "1.4.0", printed: "Ready FW:1.4.0" }],
    });

    expect((await restart.awaitReport(60_000)).version).toBe("1.4.0");
    expect(routes).toEqual(["same-port"]);
  });
});
