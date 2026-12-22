import { describe, expect, it } from "vitest";

import type {
  CalibrationRun,
  DeviceCalibration,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { CalibrationWriteResults } from "@repo/iot";

import {
  INITIAL_SESSION,
  approved,
  cancelled,
  captureEnded,
  captured,
  checking,
  disconnected,
  isApprovable,
  isSessionComplete,
  leftUnwritten,
  recorded,
  refused,
  rejected,
  writeRecorded,
  writeStarted,
  writeUnrecorded,
} from "./calibration-session";
import type { CalibrationSessionState } from "./calibration-session";

const RUN: CalibrationRun = {
  id: "44444444-4444-4444-8444-444444444444",
  definitionId: "55555555-5555-4555-8555-555555555555",
  definitionVersion: 1,
  definitionVersionId: "66666666-6666-4666-8666-666666666666",
  deviceId: "11111111-1111-4111-8111-111111111111",
  requestedBy: "22222222-2222-4222-8222-222222222222",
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
const NOT_VERIFIED = { verified: false, error: "read back 0.9", exchanges: [] };

function after(...steps: Partial<CalibrationSessionState>[]): CalibrationSessionState {
  return steps.reduce<CalibrationSessionState>((state, step) => ({ ...state, ...step }), {
    ...INITIAL_SESSION,
  });
}

function writtenWith(results: CalibrationWriteResults) {
  return after(
    captured(),
    recorded(RUN),
    approved(CALIBRATION),
    writeStarted("w"),
    writeRecorded(results),
  );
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
    expect(isSessionComplete(after(captured(), recorded(RUN), cancelled()))).toBe(false);
  });

  it("is never complete when the sensor was disconnected", () => {
    expect(isSessionComplete(after(captureEnded({ kind: "disconnected" })))).toBe(false);
    expect(
      isSessionComplete(after(captured(), recorded(RUN), approved(CALIBRATION), disconnected())),
    ).toBe(false);
  });

  it("is never complete when the server refused it", () => {
    const state = after(captured(), refused({ kind: "forbidden" }));

    expect(state.end).toEqual({ kind: "refused", refusal: { kind: "forbidden" } });
    expect(isSessionComplete(state)).toBe(false);
  });

  it("is never complete when the write reached the sensor only in part", () => {
    const state = writtenWith({ par: VERIFIED, spec: NOT_VERIFIED });

    expect(state.end).toEqual({ kind: "partlyWritten" });
    expect(isSessionComplete(state)).toBe(false);
  });

  it("is not written when no block verified, or when nothing was sent", () => {
    expect(writtenWith({ par: NOT_VERIFIED }).end).toEqual({ kind: "notWritten" });
    expect(after(approved(CALIBRATION), leftUnwritten()).end).toEqual({ kind: "notWritten" });
    expect(isSessionComplete(writtenWith({}))).toBe(false);
  });

  it("is never complete when the write went unrecorded, and keeps what was written", () => {
    const results = { par: VERIFIED };
    const state = after(
      approved(CALIBRATION),
      writeStarted("w"),
      writeUnrecorded(results, { kind: "unreachable" }),
    );

    expect(state.writeResults).toBe(results);
    expect(state.writeId).toBe("w");
    expect(isSessionComplete(state)).toBe(false);
  });

  it("is not complete while the check runs after the write", () => {
    expect(isSessionComplete(after(checking({ par: VERIFIED })))).toBe(false);
  });

  it("ends a rejected run as rejected", () => {
    expect(after(recorded(RUN), rejected()).end).toEqual({ kind: "rejected" });
  });
});

describe("isApprovable", () => {
  it("approves a computed run of a released version only", () => {
    expect(isApprovable(RUN)).toBe(true);
    expect(isApprovable({ ...RUN, status: "compute_failed" })).toBe(false);
    expect(isApprovable({ ...RUN, definitionVersionId: null })).toBe(false);
  });
});
