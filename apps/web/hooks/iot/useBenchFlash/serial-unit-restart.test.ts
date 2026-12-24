import { describe, expect, it } from "vitest";

import type { SerialPort } from "@repo/iot/transport/web";

import { SerialUnitRestart } from "./serial-unit-restart";
import type { ExpectedUnit, PortReturnRoute } from "./serial-unit-restart";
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

/** A port that goes while its unit is asked, after the unit printed this. */
interface Lost {
  lost: string;
}

interface FakeSerial {
  opens: Set<SerialPort>;
  /** When the ports in `opens` are back on the bus. */
  backAt?: number;
  granted: SerialPort[];
  replies: (UnitReply | Lost)[];
  asked?: SerialPort[];
  /** What each question was told to stop on. */
  signals?: AbortSignal[];
  /** Called after each answer, with how many are left. */
  onAnswered?: (left: number) => void;
}

/** A clock that moves only when the restart check pauses. */
function fakeAccess({
  opens,
  backAt = 0,
  granted,
  replies,
  asked = [],
  signals = [],
  onAnswered,
}: FakeSerial): SerialAccess {
  let clock = 0;

  return {
    read: (candidate, { onLost, signal } = {}) => {
      const isBack = clock >= backAt && opens.has(candidate);
      if (!isBack) {
        return Promise.resolve(undefined);
      }

      asked.push(candidate);
      if (signal !== undefined) {
        signals.push(signal);
      }
      const reply = replies.shift() ?? { printed: "" };
      onAnswered?.(replies.length);
      if ("lost" in reply) {
        onLost?.(reply.lost);
        return Promise.resolve(undefined);
      }
      return Promise.resolve(reply);
    },
    grantedPorts: () => Promise.resolve(granted),
    pause: (ms) => {
      clock += ms;
      return Promise.resolve();
    },
    now: () => clock,
  };
}

/** The port found for a unit reset on `left`, while `granted` says what is on the bus at a time. */
function portAfter(left: SerialPort, granted: (clock: number) => SerialPort[], before = [left]) {
  const access = fakeAccess({ opens: new Set(), granted: [], replies: [] });
  const restart = new SerialUnitRestart(left, before, () => undefined, {
    ...access,
    grantedPorts: () => Promise.resolve(granted(access.now())),
  });
  return restart.awaitPort(10_000);
}

function check(
  flashed: SerialPort,
  serial: FakeSerial,
  grantedBefore = [flashed],
  expected?: ExpectedUnit,
) {
  const routes: PortReturnRoute[] = [];
  const resets: SerialPort[] = [];
  const restart = new SerialUnitRestart(
    flashed,
    grantedBefore,
    (route) => routes.push(route),
    fakeAccess(serial),
    expected,
    (silent) => {
      resets.push(silent);
      return Promise.resolve();
    },
  );
  return { restart, routes, resets };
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

  it("counts the port the unit left on, the one it came back on and one chosen for it as its own", async () => {
    const flashed = port();
    const returned = port();
    const chosen = port();
    const { restart } = check(flashed, {
      opens: new Set([returned]),
      granted: [flashed, returned],
      replies: [{ version: "1.4.0", printed: "" }],
    });
    expect(restart.uses(returned)).toBe(false);

    await restart.awaitReport(60_000);
    restart.offer(chosen);

    expect([flashed, returned, chosen].map((candidate) => restart.uses(candidate))).toEqual([
      true,
      true,
      true,
    ]);
    expect(restart.uses(port())).toBe(false);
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

  it("keeps what a unit printed before its port went, and still counts the port as lost", async () => {
    const flashed = port();
    const { restart, routes } = check(flashed, {
      opens: new Set([flashed]),
      granted: [],
      replies: [{ lost: "Guru Meditation Error" }, { lost: "" }],
    });

    expect(await restart.awaitReport(6_000)).toEqual({ printed: "Guru Meditation Error" });
    expect(restart.answeredOn).toBeUndefined();
    expect(routes).toEqual(["choose-again", "choose-again"]);
  });

  it("keeps saying the port must be chosen again while none comes back", async () => {
    const { restart, routes } = check(port(), { opens: new Set(), granted: [], replies: [] });

    expect(await restart.awaitReport(6_000)).toEqual({ printed: "" });
    expect(routes).toEqual(["choose-again", "choose-again"]);
  });

  it("names the port the unit answered on, a granted twin included", async () => {
    const reset = port();
    const returned = port();
    const { restart } = check(reset, {
      opens: new Set([returned]),
      granted: [reset, returned],
      replies: [{ version: "1.3.0", printed: "Ready FW:1.3.0" }],
    });

    expect(await restart.awaitUnit(60_000)).toEqual({
      port: returned,
      reply: { version: "1.3.0", printed: "Ready FW:1.3.0" },
    });
  });

  it("hands back the port a unit answered on without a version by the deadline", async () => {
    const reset = port();
    const { restart } = check(reset, {
      opens: new Set([reset]),
      granted: [],
      replies: [{ printed: "ESP-ROM:esp32c3" }],
    });

    expect(await restart.awaitUnit(10_000)).toEqual({
      port: reset,
      reply: { printed: "ESP-ROM:esp32c3" },
    });
  });

  it("hands back no port when none answered by the deadline", async () => {
    const { restart } = check(port(), { opens: new Set(), granted: [], replies: [] });

    expect(await restart.awaitUnit(6_000)).toBeUndefined();
    expect(restart.answeredOn).toBeUndefined();
  });

  it("keeps the port a restart report came back on", async () => {
    const reset = port();
    const returned = port();
    const { restart } = check(reset, {
      opens: new Set([returned]),
      granted: [reset, returned],
      replies: [{ version: "1.4.0", printed: "" }],
    });

    expect(restart.answeredOn).toBeUndefined();
    await restart.awaitReport(60_000);

    expect(restart.answeredOn).toBe(returned);
  });

  it("resets a unit that stayed silent once more, and takes its report when it starts", async () => {
    const flashed = port();
    const { restart, routes, resets } = check(flashed, {
      opens: new Set([flashed]),
      granted: [],
      replies: [
        { printed: "", isSilent: true },
        { version: "2.3.0", printed: "" },
      ],
    });

    expect((await restart.awaitReport(60_000)).version).toBe("2.3.0");
    expect(resets).toEqual([flashed]);
    expect(routes).toEqual(["silent", "same-port"]);
  });

  it("resets a silent unit only once, and goes on asking until it is plugged in again", async () => {
    const flashed = port();
    const replugged = port();
    const opens = new Set([flashed]);
    const granted: SerialPort[] = [flashed];
    const silent = { printed: "", isSilent: true };
    const { restart, routes, resets } = check(flashed, {
      opens,
      granted,
      replies: [silent, silent, silent, { version: "2.3.0", printed: "" }],
      onAnswered: (left) => {
        const isPluggedInAgain = left === 1;
        if (isPluggedInAgain) {
          opens.delete(flashed);
          opens.add(replugged);
          granted.splice(0, 1, replugged);
        }
      },
    });

    expect((await restart.awaitUnit(60_000))?.port).toBe(replugged);
    expect(resets).toEqual([flashed]);
    expect(routes).toEqual(["silent", "silent", "silent", "granted-port"]);
  });

  it("finds a unit plugged in again after a person had chosen its port", async () => {
    const chosen = port();
    const replugged = port();
    const { restart, routes } = check(port(), {
      opens: new Set([replugged]),
      granted: [replugged],
      replies: [{ version: "2.3.0", printed: "" }],
    });

    restart.offer(chosen);

    expect((await restart.awaitUnit(60_000))?.port).toBe(replugged);
    expect(routes).toEqual(["granted-port"]);
  });

  describe.each(["minipar", "ambit", "ambyte"] as const)("for a flashed %s", (family) => {
    const expected: ExpectedUnit = { serialNumber: "94A9901C2B3D", family };
    const own: UnitReply = { version: "1.4.0", serial: "94:a9:90:1c:2b:3d", printed: "own" };
    const another: UnitReply = { version: "1.4.0", serial: "94:a9:90:1c:2b:ff", printed: "other" };

    it("passes over another unit on the port a person chose, and takes its own once it is back", async () => {
      const flashed = port();
      const chosen = port();
      const { restart, routes } = check(
        flashed,
        { opens: new Set([flashed, chosen]), granted: [], replies: [another, own] },
        [flashed],
        expected,
      );
      restart.offer(chosen);

      expect(await restart.awaitReport(60_000)).toEqual(own);
      expect(restart.answeredOn).toBe(flashed);
      expect(routes).toEqual(["choose-again", "same-port"]);
    });

    it("reports the other unit's MAC, and nothing it printed, when only that one answered", async () => {
      const flashed = port();
      const { restart } = check(
        flashed,
        {
          opens: new Set([flashed]),
          granted: [],
          replies: Array.from({ length: 5 }, () => another),
        },
        [flashed],
        expected,
      );

      expect(await restart.awaitReport(8_000)).toEqual({
        printed: "",
        otherSerial: "94:a9:90:1c:2b:ff",
      });
      expect(restart.answeredOn).toBeUndefined();
    });

    it("keeps a chosen port that has not opened yet while another unit answers on the flashed one", async () => {
      const flashed = port();
      const chosen = port();
      const opens = new Set([flashed]);
      const { restart } = check(
        flashed,
        {
          opens,
          granted: [],
          replies: [another, own],
          onAnswered: () => opens.add(chosen),
        },
        [flashed],
        expected,
      );
      restart.offer(chosen);

      expect(await restart.awaitReport(60_000)).toEqual(own);
      expect(restart.answeredOn).toBe(chosen);
    });
  });

  it("holds a unit whose device has a typed serial to the MAC of its chip", async () => {
    const flashed = port();
    const chosen = port();
    const own: UnitReply = { version: "1.7.1", serial: "A4:CF:12:6B:3E:01", printed: "own" };
    const another: UnitReply = { version: "1.7.1", serial: "A4:CF:12:6B:3E:FF", printed: "other" };
    const { restart } = check(
      flashed,
      { opens: new Set([flashed, chosen]), granted: [], replies: [another, own] },
      [flashed],
      { serialNumber: "MP-07", family: "minipar" },
    );
    restart.offer(chosen);

    expect(await restart.awaitReport(60_000, "a4:cf:12:6b:3e:01")).toEqual(own);
    expect(restart.answeredOn).toBe(flashed);
  });

  it("ends at once on a unit that names another family, whose version it never gives", async () => {
    const flashed = port();
    const otherFamily: UnitReply = { printed: "MiniPAR,1.1,1.7.1", otherFamily: "minipar" };
    const asked: SerialPort[] = [];
    const { restart } = check(flashed, {
      opens: new Set([flashed]),
      granted: [],
      replies: [otherFamily],
      asked,
    });

    expect(await restart.awaitUnit(30_000)).toEqual({ port: flashed, reply: otherFamily });
    expect(asked).toHaveLength(1);
  });

  it("asks no port again once it is stopped, and lets go of the one it was asking", async () => {
    const flashed = port();
    const asked: SerialPort[] = [];
    const signals: AbortSignal[] = [];
    const { restart, routes } = check(flashed, {
      opens: new Set([flashed]),
      granted: [],
      replies: [{ printed: "one" }, { printed: "two" }, { printed: "three" }],
      asked,
      signals,
      onAnswered: (left) => {
        if (left === 1) {
          restart.stop();
        }
      },
    });

    expect(await restart.awaitUnit(30_000)).toBeUndefined();
    expect(asked).toHaveLength(2);
    expect(routes).toEqual(["same-port"]);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });

  it("opens nothing when it is stopped while the unit still boots", async () => {
    const flashed = port();
    const asked: SerialPort[] = [];
    const { restart } = check(flashed, {
      opens: new Set([flashed]),
      granted: [],
      replies: [{ version: "1.4.0", printed: "" }],
      asked,
    });

    const search = restart.awaitUnit(30_000);
    restart.stop();

    expect(await search).toBeUndefined();
    expect(asked).toEqual([]);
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

  it("finds the port a reset unit came back as once it is on the bus, passing over a neighbour", async () => {
    const left = port();
    const returned = port();
    const neighbour = port();

    const found = portAfter(left, (clock) => (clock < 4000 ? [neighbour] : [neighbour, returned]), [
      left,
      neighbour,
    ]);

    await expect(found).resolves.toBe(returned);
  });

  it("keeps the port a reset unit is still on, and finds none for one that stays away", async () => {
    const left = port();

    await expect(portAfter(left, () => [left])).resolves.toBe(left);
    await expect(portAfter(left, () => [])).resolves.toBeUndefined();
  });
});
