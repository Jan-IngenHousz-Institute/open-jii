import { fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { INITIAL_SESSION } from "~/features/calibration/domain/calibration-session";
import type {
  CalibrationSessionState,
  SessionEnd,
} from "~/features/calibration/domain/calibration-session";

import type { DeviceCalibration } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { CalibrationWriteResults } from "@repo/iot";

import { CalibrationSessionEnd } from "./calibration-session-end";

vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
  }),
}));
vi.mock("~/features/calibration/hooks/use-refusal-sentence", () => ({
  useRefusalSentence: () => (refusal: { kind: string }) => `refusal ${refusal.kind}`,
}));

const CALIBRATION: DeviceCalibration = {
  id: "77777777-7777-4777-8777-777777777777",
  deviceId: "11111111-1111-4111-8111-111111111111",
  runId: "44444444-4444-4444-8444-444444444444",
  blocks: { par: { coefficients: { slope: 0.96 } }, spec: { coefficients: { gain: 1.2 } } },
  approvedBy: "22222222-2222-4222-8222-222222222222",
  validFrom: "2026-12-01T00:00:00.000Z",
  supersededAt: null,
  writtenToDeviceAt: null,
  writtenSerial: null,
  writeResults: null,
  writes: [],
  blockWrittenAt: { par: null, spec: null },
  verification: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

const PARTLY: CalibrationWriteResults = {
  par: { verified: true, exchanges: [] },
  spec: { verified: false, error: "read back 0.9", exchanges: [] },
};

function endedWith(
  end: SessionEnd,
  rest: Partial<CalibrationSessionState> = {},
): CalibrationSessionState {
  return { ...INITIAL_SESSION, phase: "ended", end, ...rest };
}

function renderEnd(state: CalibrationSessionState) {
  const onRetryReport = vi.fn();
  const onRetrySubmit = vi.fn();
  render(
    <CalibrationSessionEnd
      state={state}
      onRetryReport={onRetryReport}
      onRetrySubmit={onRetrySubmit}
    />,
  );
  return { onRetryReport, onRetrySubmit };
}

describe("CalibrationSessionEnd", () => {
  it("says a write verified only in part needs running again, block by block", () => {
    renderEnd(
      endedWith({ kind: "partlyWritten" }, { calibration: CALIBRATION, writeResults: PARTLY }),
    );

    expect(screen.getByText("end.partlyWritten")).toBeTruthy();
    expect(screen.getByText('end.blockVerified {"block":"par"}')).toBeTruthy();
    expect(screen.getByText('end.blockNotVerified {"block":"spec"}: read back 0.9')).toBeTruthy();
    expect(screen.queryByText("end.written")).toBeNull();
  });

  it("says a stopped run is not a calibration", () => {
    renderEnd(endedWith({ kind: "cancelled" }));

    expect(screen.getByText("end.cancelled")).toBeTruthy();
    expect(screen.queryByText("end.written")).toBeNull();
  });

  it("says a refused run could not go on, in the refusal's own words", () => {
    renderEnd(endedWith({ kind: "refused", refusal: { kind: "forbidden" } }));

    expect(screen.getByText("end.refused")).toBeTruthy();
    expect(screen.getByText("refusal forbidden")).toBeTruthy();
  });

  it("offers to record again a write the server did not record, under the same write id", () => {
    const { onRetryReport } = renderEnd(
      endedWith(
        { kind: "unrecorded", refusal: { kind: "unreachable" } },
        { calibration: CALIBRATION, writeId: "write-1", writeResults: PARTLY },
      ),
    );

    expect(screen.getByText("end.unrecorded")).toBeTruthy();
    fireEvent.press(screen.getByText("end.retryReport"));

    expect(onRetryReport).toHaveBeenCalled();
  });

  it("offers no retry for a report a later approval refused for good", () => {
    renderEnd(
      endedWith(
        {
          kind: "unrecorded",
          refusal: {
            kind: "reason",
            reason: {
              code: "CALIBRATION_SUPERSEDED",
              details: { supersededAt: "2026-12-02T00:00:00.000Z" },
            },
          },
        },
        { calibration: CALIBRATION, writeId: "write-1", writeResults: PARTLY },
      ),
    );

    expect(screen.getByText("end.unrecorded")).toBeTruthy();
    expect(screen.queryByText("end.retryReport")).toBeNull();
  });

  it("offers to send kept readings again when recording the run failed", () => {
    const { onRetrySubmit } = renderEnd(
      endedWith(
        { kind: "unsubmitted", refusal: { kind: "unreachable" } },
        { readings: { payload: { dark: [{ par_raw: 0.4 }] }, skipped: [], preInfo: {} } },
      ),
    );

    expect(screen.getByText("end.unsubmitted")).toBeTruthy();
    expect(screen.getByText("refusal unreachable")).toBeTruthy();
    fireEvent.press(screen.getByText("end.retrySubmit"));

    expect(onRetrySubmit).toHaveBeenCalled();
  });

  it("offers no retry for a session that ended any other way", () => {
    renderEnd(endedWith({ kind: "disconnected" }));

    expect(screen.getByText("end.disconnected")).toBeTruthy();
    expect(screen.queryByText("end.retryReport")).toBeNull();
  });
});
