import { describe, expect, it } from "vitest";

import type { AmbyteClockReading, AmbyteIdentity } from "@repo/iot";
import { AmbyteRefusal, AmbyteTransportError, AmbyteUnknownOutcome } from "@repo/iot";

import { AmbyteUnitCheck } from "./ambyte-unit-check";
import type { AmbyteClock } from "./ambyte-unit-check";
import type { UnitCheckResult } from "./bench-flash";

const THING_NAME = "ambyte-94A9901C2B3D";
const NOW_MS = 1_766_400_000_123;

const identity = (overrides: Partial<AmbyteIdentity> = {}): AmbyteIdentity => ({
  mac: "94:A9:90:1C:2B:3D",
  thingName: THING_NAME,
  firmware: "2.3.0",
  contract: 1,
  schedule: {
    source: "EMBEDDED_DEFAULT",
    sha256: null,
    workbookVersionId: null,
    scriptVersion: null,
  },
  capabilities: ["identity", "rtc"],
  storage: null,
  ...overrides,
});

class FakeClock implements AmbyteClock {
  readonly asked: number[] = [];

  constructor(private readonly answer: () => Promise<AmbyteClockReading>) {}

  set(epochSeconds: number): Promise<AmbyteClockReading> {
    this.asked.push(epochSeconds);
    return this.answer();
  }
}

const setClock = () =>
  new FakeClock(() => Promise.resolve({ epochSeconds: 1_766_400_000, utc: "2025-12-22 10:40:00" }));

const check = (clock: AmbyteClock) => new AmbyteUnitCheck(THING_NAME, clock, () => NOW_MS);

/** The clock's outcome of a check that passed; a failed check has none. */
const clockOf = (result: UnitCheckResult) =>
  result.outcome === "passed" ? result.unit.clock : null;

describe("AmbyteUnitCheck", () => {
  it("passes once identity names this device's thing name, and sets the clock to the current second", async () => {
    const clock = setClock();

    const result = await check(clock).run({ version: "2.3.0", printed: "", identity: identity() });

    expect(clock.asked).toEqual([1_766_400_000]);
    expect(result).toEqual({
      outcome: "passed",
      unit: {
        firmware: "2.3.0",
        schedule: identity().schedule,
        clock: { outcome: "set", utc: "2025-12-22 10:40:00" },
        wifi: { outcome: "notChecked" },
      },
    });
  });

  it("fails on another thing name, naming both, and leaves the clock alone", async () => {
    const clock = setClock();

    const result = await check(clock).run({
      version: "2.3.0",
      printed: "",
      identity: identity({ thingName: "ambyte-OTHER" }),
    });

    expect(clock.asked).toEqual([]);
    expect(result).toEqual({
      outcome: "failed",
      failure: {
        step: "check_identity",
        code: "THING_NAME_MISMATCH",
        values: { expected: THING_NAME, reported: "ambyte-OTHER" },
      },
    });
  });

  it("fails when identity names no thing name, or never came", async () => {
    const unreadable = {
      outcome: "failed",
      failure: { step: "check_identity", code: "THING_NAME_UNREADABLE", values: {} },
    };

    expect(
      await check(setClock()).run({ printed: "", identity: identity({ thingName: null }) }),
    ).toEqual(unreadable);
    expect(await check(setClock()).run({ version: "2.3.0", printed: "" })).toEqual(unreadable);
  });

  it("still passes when the unit refuses rtc set, saying the clock is not set and what it printed", async () => {
    const clock = new FakeClock(() =>
      Promise.reject(new AmbyteRefusal("rtc set", "failed", "E: RTC not present ")),
    );

    const result = await check(clock).run({ printed: "", identity: identity() });

    expect(clockOf(result)).toEqual({ outcome: "refused", unitMessage: "E: RTC not present" });
  });

  it("reports an unknown outcome and a lost link as such, never as a refusal", async () => {
    const unknown = new FakeClock(() =>
      Promise.reject(new AmbyteUnknownOutcome("rtc set", "store changed")),
    );
    const unreachable = new FakeClock(() =>
      Promise.reject(new AmbyteTransportError("The reply never finished")),
    );

    const unknownResult = await check(unknown).run({ printed: "", identity: identity() });
    const unreachableResult = await check(unreachable).run({ printed: "", identity: identity() });

    expect(clockOf(unknownResult)).toEqual({ outcome: "unknown" });
    expect(clockOf(unreachableResult)).toEqual({ outcome: "unreachable" });
  });
});
