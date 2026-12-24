import { describe, expect, it } from "vitest";

import type {
  CalibrationRun,
  DeviceCalibration,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { CalibrationWriteResults } from "@repo/iot";

import { supersededRefusal } from "./calibration-refusal";
import type { CalibrationRefusal } from "./calibration-refusal";
import {
  INITIAL_SESSION,
  approved,
  calibrationRead,
  cancelled,
  canWriteAgain,
  captureEnded,
  captured,
  checking,
  decisionFailed,
  isApprovable,
  isSessionComplete,
  lastWriteReported,
  leftUnwritten,
  nothingInForce,
  recorded,
  rejected,
  replacedBeforeWriting,
  replacedOnSensor,
  submitFailed,
  writeAgain,
  writeRecorded,
  writeRequested,
  writeStarted,
  writeUnrecorded,
  writeUnsent,
} from "./calibration-session";
import type { CalibrationSessionState } from "./calibration-session";

const RUN: CalibrationRun = {
  id: "44444444-4444-4444-8444-444444444444",
  definitionId: "55555555-5555-4555-8555-555555555555",
  definitionVersion: 1,
  definitionVersionId: "66666666-6666-4666-8666-666666666666",
  deviceId: "11111111-1111-4111-8111-111111111111",
  requestedBy: "22222222-2222-4222-8222-222222222222",
  unitName: null,
  sittingId: null,
  inputSource: "bench_wizard",
  status: "computed",
  blocks: { par: { status: "computed", coefficients: { slope: 0.96, intercept: -1.08 } } },
  skippedSeries: null,
  instruments: null,
  preInfo: null,
  postInfo: null,
  firmwareVersion: "1.4.0",
  errorMessage: null,
  reviewedBy: null,
  reviewedAt: null,
  finishedAt: "2026-12-01T00:00:00.000Z",
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

const CALIBRATION: DeviceCalibration = {
  id: "77777777-7777-4777-8777-777777777777",
  deviceId: RUN.deviceId,
  runId: RUN.id,
  blocks: { par: { coefficients: { slope: 0.96, intercept: -1.08 } } },
  approvedBy: RUN.requestedBy,
  validFrom: "2026-12-01T00:00:00.000Z",
  supersededAt: null,
  blockSupersededAt: { par: null },
  writtenToDeviceAt: null,
  writtenSerial: null,
  writeResults: null,
  writes: [],
  blockWrittenAt: { par: null },
  verification: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

const VERIFIED = { verified: true, exchanges: [] };
const NOT_VERIFIED = {
  verified: false,
  error: "read back 0.9",
  exchanges: [{ command: "cal_par_slope,0.96", reply: "0.96" }],
};
const ONLY_ASKED = {
  verified: false,
  error: "Could not read what the device holds",
  isUnchanged: true,
  exchanges: [{ command: "get_cal_par", reply: "???" }],
};
const NEVER_SENT = { verified: false, error: 'No writers for block "gain"', exchanges: [] };

const READINGS = {
  payload: { dark: [{ par_raw: 0.4 }] },
  skipped: [],
  preInfo: { fw: "1.4.0" },
  reportedSerial: "A4:CF:12:6B:3E:01",
};
const SERIAL = READINGS.reportedSerial;

function writeOf(results: CalibrationWriteResults) {
  return { results, postInfo: undefined, verification: undefined };
}

function after(...steps: Partial<CalibrationSessionState>[]): CalibrationSessionState {
  return steps.reduce<CalibrationSessionState>((state, step) => ({ ...state, ...step }), {
    ...INITIAL_SESSION,
  });
}

const REPLACED_AT = "2026-12-02T00:00:00.000Z";

/** The approved calibration with PAR and spectral blocks, the named ones replaced since. */
function twoBlocks(...replaced: string[]): DeviceCalibration {
  const replacedAt = (block: string) => (replaced.includes(block) ? REPLACED_AT : null);
  return {
    ...CALIBRATION,
    blocks: { ...CALIBRATION.blocks, spec: { coefficients: { gain: 1.2 } } },
    supersededAt: replaced.length === 2 ? REPLACED_AT : null,
    blockSupersededAt: { par: replacedAt("par"), spec: replacedAt("spec") },
    blockWrittenAt: { par: null, spec: null },
  };
}

function writing(calibration = CALIBRATION): CalibrationSessionState {
  return after(captured(READINGS), recorded(RUN), approved(calibration), writeStarted("w", SERIAL));
}

function writtenWith(results: CalibrationWriteResults, from = writing()) {
  return after(from, writeRecorded(from, writeOf(results)));
}

function unrecordedWith(results: CalibrationWriteResults, refusal: CalibrationRefusal) {
  return after(writing(), writeUnrecorded(writing(), writeOf(results), refusal));
}

describe("a calibration session", () => {
  it("walks capture, record, review, confirm and write to complete", () => {
    const state = writtenWith({ par: VERIFIED });

    expect(state.phase).toBe("ended");
    expect(state.end).toEqual({ kind: "written" });
    expect(isSessionComplete(state)).toBe(true);
  });

  it("is never complete when the operator stopped it", () => {
    const state = after(captureEnded({ kind: "stopped" }));

    expect(state.end).toEqual({ kind: "cancelled" });
    expect(isSessionComplete(state)).toBe(false);
    expect(isSessionComplete(after(captured(READINGS), recorded(RUN), cancelled()))).toBe(false);
  });

  it("is never complete when the sensor was disconnected", () => {
    expect(isSessionComplete(after(captureEnded({ kind: "disconnected" })))).toBe(false);
  });

  it("is never complete when the server refused it", () => {
    const state = after(captured(READINGS), submitFailed({ kind: "forbidden" }));

    expect(state.end).toEqual({ kind: "refused", refusal: { kind: "forbidden" } });
    expect(isSessionComplete(state)).toBe(false);
  });

  it("is never complete when the write reached the sensor only in part", () => {
    const state = writtenWith({ par: VERIFIED, spec: NOT_VERIFIED });

    expect(state.end).toEqual({ kind: "partlyWritten" });
    expect(isSessionComplete(state)).toBe(false);
  });

  it("tells a write nothing was sent for from one that could not be verified", () => {
    expect(writtenWith({ par: NOT_VERIFIED }).end).toEqual({ kind: "unverified" });
    expect(writtenWith({ gain: NEVER_SENT }).end).toEqual({ kind: "notWritten" });
    expect(after(approved(CALIBRATION), leftUnwritten(INITIAL_SESSION)).end).toEqual({
      kind: "notWritten",
    });
    expect(isSessionComplete(writtenWith({ par: NOT_VERIFIED }))).toBe(false);
    expect(isSessionComplete(writtenWith({}))).toBe(false);
  });

  it("is never complete when a block the phone has no writer for stayed on record", () => {
    const state = writtenWith({ par: VERIFIED, gain: NEVER_SENT });

    expect(state.end).toEqual({ kind: "partlySent" });
    expect(isSessionComplete(state)).toBe(false);
  });

  it("goes back to confirming the same calibration to write it again", () => {
    const unverified = writtenWith({ par: NOT_VERIFIED });
    const state = after(unverified, writeAgain(unverified));

    expect(state).toMatchObject({ phase: "confirming", calibration: CALIBRATION, end: null });
  });

  it("still warns of the earlier write when the next one is left, or could not start and is left", () => {
    const unverified = writtenWith({ par: NOT_VERIFIED });
    const again = after(unverified, writeAgain(unverified));

    expect(after(again, leftUnwritten(again)).end).toEqual({ kind: "unverified" });

    const unsent = after(again, writeRequested(), writeUnsent({ kind: "disconnected" }));
    expect(after(unsent, leftUnwritten(unsent)).end).toEqual({ kind: "unverified" });
  });

  it("goes back to waiting for the write, with the reason, when it could not start", () => {
    const state = after(
      approved(CALIBRATION),
      writeRequested(),
      writeUnsent({ kind: "disconnected" }),
    );

    expect(state).toMatchObject({
      phase: "confirming",
      calibration: CALIBRATION,
      writeObstacle: { kind: "disconnected" },
      end: null,
    });
    expect(after(state, writeRequested()).writeObstacle).toBeNull();
    expect(after(state, leftUnwritten(state)).end).toEqual({ kind: "notWritten" });
  });

  it("keeps an unrecorded write's report until the next write starts", () => {
    const outcome = writeOf({ par: NOT_VERIFIED });
    const unrecorded = unrecordedWith(outcome.results, { kind: "unreachable" });
    const asked = after(unrecorded, writeAgain(unrecorded), writeRequested());
    expect(asked).toMatchObject({ writeId: "w", writeResults: outcome.results });

    expect(after(asked, lastWriteReported(asked, null)).lastWriteEnd).toEqual({
      kind: "unverified",
    });
    expect(after(asked, lastWriteReported(asked, { kind: "failed" })).lastWriteEnd).toEqual({
      kind: "unrecorded",
      reach: "unverified",
      refusal: { kind: "failed" },
    });
  });

  it("ends, still warning of the last write, when its report finds the calibration replaced", () => {
    const refusal = supersededRefusal("2026-12-02T00:00:00.000Z");
    const unrecorded = unrecordedWith({ par: NOT_VERIFIED }, { kind: "unreachable" });
    const asked = after(unrecorded, writeAgain(unrecorded), writeRequested());

    expect(after(asked, lastWriteReported(asked, refusal))).toMatchObject({
      phase: "ended",
      end: { kind: "unrecorded", reach: "unverified", refusal },
    });
  });

  it("writes nothing of a calibration a later approval replaced before its own was answered", () => {
    const supersededAt = "2026-12-02T00:00:00.000Z";
    const state = after(approved({ ...CALIBRATION, supersededAt }));

    expect(state).toMatchObject({ phase: "ended", calibration: null });
    expect(state.end).toEqual({
      kind: "refused",
      refusal: {
        kind: "reason",
        reason: { code: "CALIBRATION_SUPERSEDED", details: { supersededAt } },
      },
    });
  });

  it("drops what the last write read before the next one starts", () => {
    const partly = writtenWith({ par: VERIFIED, spec: NOT_VERIFIED });

    expect(after(partly, writeAgain(partly), writeStarted("w2", SERIAL))).toMatchObject({
      writeId: "w2",
      writeResults: null,
      postInfo: null,
      verification: null,
    });
  });

  it("is never complete when the write went unrecorded, and keeps all its report carries", () => {
    const results = { par: VERIFIED };
    const postInfo = { fw: "1.4.0" };
    const verification = { par_check: [{ par: 150 }] };
    const outcome = { results, postInfo, verification };
    const state = after(writing(), writeUnrecorded(writing(), outcome, { kind: "unreachable" }));

    expect(state.writeResults).toBe(results);
    expect(state.postInfo).toBe(postInfo);
    expect(state.verification).toBe(verification);
    expect(state.writeId).toBe("w");
    expect(state.writtenSerial).toBe(SERIAL);
    expect(isSessionComplete(state)).toBe(false);
  });

  it("keeps the readings when recording the run failed, so they can be sent again", () => {
    const state = after(captured(READINGS), submitFailed({ kind: "unreachable" }));

    expect(state.end).toEqual({ kind: "unsubmitted", refusal: { kind: "unreachable" } });
    expect(state.readings).toBe(READINGS);
    expect(isSessionComplete(state)).toBe(false);
    expect(
      after(captured(READINGS), submitFailed({ kind: "unreachable" }), captured(READINGS)),
    ).toMatchObject({ phase: "recording", end: null, readings: READINGS });
  });

  it("says how far an unrecorded write got on the sensor", () => {
    const reachOf = (results: CalibrationWriteResults) =>
      unrecordedWith(results, { kind: "unreachable" }).end;

    expect(reachOf({ par: VERIFIED })).toMatchObject({ kind: "unrecorded", reach: "written" });
    expect(reachOf({ par: NOT_VERIFIED })).toMatchObject({
      kind: "unrecorded",
      reach: "unverified",
    });
  });

  it("keeps no readings open to send once the server refused the run", () => {
    const refusal: CalibrationRefusal = {
      kind: "refused",
      message: "Marked as a bench reference",
    };

    expect(after(captured(READINGS), submitFailed(refusal)).end).toEqual({
      kind: "refused",
      refusal,
    });
  });

  it("leaves the run open to decide on when no answer came, and ends it when refused", () => {
    const reviewing = after(captured(READINGS), recorded(RUN));

    expect(after(reviewing, decisionFailed({ kind: "unreachable" }))).toMatchObject({
      phase: "reviewing",
      run: RUN,
      decisionFailure: { kind: "unreachable" },
      end: null,
    });
    expect(after(reviewing, decisionFailed({ kind: "forbidden" })).end).toEqual({
      kind: "refused",
      refusal: { kind: "forbidden" },
    });
  });

  it("is not complete while the check runs after the write", () => {
    expect(isSessionComplete(after(checking({ par: VERIFIED })))).toBe(false);
  });

  it("ends a rejected run as rejected", () => {
    expect(after(recorded(RUN), rejected()).end).toEqual({ kind: "rejected" });
  });
});

describe("a write the unit took nothing of", () => {
  it("ends as not written when the unit was only asked, and can be written again", () => {
    const state = writtenWith({ par: ONLY_ASKED });

    expect(state.end).toEqual({ kind: "notWritten" });
    expect(canWriteAgain(state)).toBe(true);
  });

  it("still warns of the write before it", () => {
    const cut = writtenWith({ par: NOT_VERIFIED });
    const again = after(cut, writeAgain(cut), writeStarted("w2", SERIAL));

    expect(writtenWith({ par: ONLY_ASKED }, again).end).toEqual({ kind: "unverified" });
  });
});

describe("a calibration that later approvals replaced blocks of", () => {
  /** The write went out for both blocks, and its report's answer names what was replaced since. */
  function answeredWith(results: CalibrationWriteResults, ...replaced: string[]) {
    return writtenWith(
      results,
      after(writing(twoBlocks()), calibrationRead(twoBlocks(...replaced))),
    );
  }

  it("never ends as written with a replaced block on the sensor, and names it", () => {
    const state = answeredWith({ par: VERIFIED, spec: VERIFIED }, "par");

    expect(state.end).toEqual({ kind: "replaced", reach: "written" });
    expect(replacedOnSensor(state)).toEqual(["par"]);
    expect(replacedBeforeWriting(state)).toEqual([]);
    expect(isSessionComplete(state)).toBe(false);
    expect(canWriteAgain(state)).toBe(false);
  });

  it("says how far the blocks still in force got, which can be written again", () => {
    const state = answeredWith({ par: VERIFIED, spec: NOT_VERIFIED }, "par");

    expect(state.end).toEqual({ kind: "replaced", reach: "unverified" });
    expect(canWriteAgain(state)).toBe(true);
  });

  it("offers nothing to write again once every block is replaced", () => {
    const state = answeredWith({ par: NOT_VERIFIED, spec: VERIFIED }, "par", "spec");

    expect(state.end).toEqual({ kind: "replaced", reach: null });
    expect(replacedOnSensor(state)).toEqual(["par", "spec"]);
    expect(canWriteAgain(state)).toBe(false);
  });

  it("names every block it put there when the report itself is refused as replaced", () => {
    const state = unrecordedWith({ par: NOT_VERIFIED }, supersededRefusal(REPLACED_AT));

    expect(replacedOnSensor(state)).toEqual(["par"]);
  });

  it("ends as written without a block that was replaced before the first byte, and names it", () => {
    const state = writtenWith({ spec: VERIFIED }, writing(twoBlocks("par")));

    expect(state.end).toEqual({ kind: "written" });
    expect(replacedOnSensor(state)).toEqual([]);
    expect(replacedBeforeWriting(state)).toEqual(["par"]);
  });

  it("ends as refused when nothing was in force before the first byte", () => {
    const asked = after(writing(twoBlocks()), calibrationRead(twoBlocks("par", "spec")));

    expect(after(asked, nothingInForce(asked))).toMatchObject({
      phase: "ended",
      end: { kind: "refused", refusal: supersededRefusal(REPLACED_AT) },
    });
  });

  it("names what an earlier write left there when nothing is in force any more", () => {
    const cut = writtenWith({ par: NOT_VERIFIED }, writing(twoBlocks()));
    const asked = after(cut, writeAgain(cut), calibrationRead(twoBlocks("par", "spec")));
    const state = after(asked, nothingInForce(asked));

    expect(state.end).toEqual({ kind: "replaced", reach: null });
    expect(replacedOnSensor(state)).toEqual(["par"]);
  });
});

describe("canWriteAgain", () => {
  it("offers a write again only where a block that was tried is not verified", () => {
    expect(canWriteAgain(writtenWith({ par: NOT_VERIFIED }))).toBe(true);
    expect(canWriteAgain(writtenWith({ par: VERIFIED, spec: NOT_VERIFIED }))).toBe(true);
    expect(canWriteAgain(writtenWith({ par: VERIFIED, gain: NEVER_SENT }))).toBe(false);
    expect(canWriteAgain(writtenWith({ gain: NEVER_SENT }))).toBe(false);
    expect(canWriteAgain(writtenWith({ par: VERIFIED }))).toBe(false);
    expect(canWriteAgain(INITIAL_SESSION)).toBe(false);
  });

  it("offers it whether or not the server recorded the last one", () => {
    const partly = { par: VERIFIED, spec: NOT_VERIFIED };

    expect(canWriteAgain(unrecordedWith({ par: NOT_VERIFIED }, { kind: "unreachable" }))).toBe(
      true,
    );
    expect(canWriteAgain(unrecordedWith(partly, { kind: "forbidden" }))).toBe(true);
    expect(canWriteAgain(unrecordedWith({ par: VERIFIED }, { kind: "unreachable" }))).toBe(false);
  });

  it("never offers to write a calibration that a later approval replaced", () => {
    const refusal = supersededRefusal(REPLACED_AT);

    expect(canWriteAgain(unrecordedWith({ par: NOT_VERIFIED }, refusal))).toBe(false);
  });
});

describe("isApprovable", () => {
  it("approves a computed run of a released version only", () => {
    expect(isApprovable(RUN)).toBe(true);
    expect(isApprovable({ ...RUN, status: "compute_failed" })).toBe(false);
    expect(isApprovable({ ...RUN, definitionVersionId: null })).toBe(false);
  });
});
