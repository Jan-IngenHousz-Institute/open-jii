import { beforeEach, describe, expect, it } from "vitest";
import { INITIAL_SESSION, isRunOpen } from "~/features/calibration/domain/calibration-session";

import { useCalibrationSessionStore } from "./use-calibration-session-store";

function sessionNow() {
  return useCalibrationSessionStore.getState();
}

beforeEach(() => {
  useCalibrationSessionStore.setState(INITIAL_SESSION);
});

describe("useCalibrationSessionStore", () => {
  it("moves on the run that is open", () => {
    sessionNow().open("run-1");

    sessionNow().writeBrokenOff("run-1");

    expect(sessionNow()).toMatchObject({ phase: "ended", end: { kind: "unverified" } });
  });

  it("ignores a step of a run that was closed, whether or not another is open", () => {
    sessionNow().open("run-1");
    sessionNow().close("run-1");
    sessionNow().writeBrokenOff("run-1");
    expect(sessionNow()).toMatchObject(INITIAL_SESSION);

    sessionNow().open("run-2");
    sessionNow().writeBrokenOff("run-1");
    expect(sessionNow()).toMatchObject({ sessionId: "run-2", end: null });
  });

  it("leaves a later run open when an earlier one closes after it", () => {
    sessionNow().open("run-1");
    sessionNow().open("run-2");

    sessionNow().close("run-1");

    expect(isRunOpen(sessionNow())).toBe(true);
    sessionNow().close("run-2");
    expect(isRunOpen(sessionNow())).toBe(false);
  });
});
