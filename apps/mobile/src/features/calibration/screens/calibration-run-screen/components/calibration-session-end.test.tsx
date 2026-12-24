import { fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { INITIAL_SESSION, writeRecorded } from "~/features/calibration/domain/calibration-session";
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
  blockSupersededAt: { par: null, spec: null },
  writtenToDeviceAt: null,
  writtenSerial: null,
  writeResults: null,
  writes: [],
  blockWrittenAt: { par: null, spec: null },
  verification: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

const REPLACED_AT = "2026-12-02T00:00:00.000Z";
const PAR_REPLACED: DeviceCalibration = {
  ...CALIBRATION,
  blockSupersededAt: { par: REPLACED_AT, spec: null },
};

const VERIFIED = { verified: true, exchanges: [] };
const CUT = {
  verified: false,
  error: "read back 0.9",
  exchanges: [{ command: "cal_par_slope,0.96", reply: "0.9" }],
};
const PARTLY: CalibrationWriteResults = { par: VERIFIED, spec: CUT };

function writtenOn(calibration: DeviceCalibration, results: CalibrationWriteResults) {
  return { calibration, writeResults: results, standing: results };
}

function endedWith(
  end: SessionEnd,
  rest: Partial<CalibrationSessionState> = {},
): CalibrationSessionState {
  return { ...INITIAL_SESSION, phase: "ended", end, ...rest };
}

function renderEnd(state: CalibrationSessionState) {
  const onRetryReport = vi.fn();
  const onRetrySubmit = vi.fn();
  const onWriteAgain = vi.fn();
  render(
    <CalibrationSessionEnd
      state={state}
      onRetryReport={onRetryReport}
      onRetrySubmit={onRetrySubmit}
      onWriteAgain={onWriteAgain}
    />,
  );
  return { onRetryReport, onRetrySubmit, onWriteAgain };
}

describe("CalibrationSessionEnd", () => {
  it("says nothing was sent after Not now, and warns of nothing", () => {
    renderEnd(endedWith({ kind: "notWritten" }, { calibration: CALIBRATION }));

    expect(screen.getByText("end.notWritten")).toBeTruthy();
    expect(screen.queryByText("end.unverified")).toBeNull();
    expect(screen.queryByText("end.writeAgain")).toBeNull();
  });

  it("warns that the sensor may hold part of a write nothing verified, and offers it again", () => {
    const { onWriteAgain } = renderEnd(
      endedWith({ kind: "unverified" }, writtenOn(CALIBRATION, { par: CUT })),
    );

    expect(screen.getByText("end.unverified")).toBeTruthy();
    expect(screen.queryByText("end.notWritten")).toBeNull();
    fireEvent.press(screen.getByText("end.writeAgain"));

    expect(onWriteAgain).toHaveBeenCalled();
  });

  it("offers no write again where the rest of the calibration has no way onto the sensor", () => {
    renderEnd(endedWith({ kind: "partlySent" }, { calibration: CALIBRATION }));

    expect(screen.getByText("end.partlySent")).toBeTruthy();
    expect(screen.queryByText("end.writeAgain")).toBeNull();
  });

  it("never says the coefficients are on the sensor when an unrecorded write was not verified", () => {
    renderEnd(
      endedWith(
        { kind: "unrecorded", refusal: { kind: "unreachable" }, reach: "unverified" },
        { ...writtenOn(CALIBRATION, { par: CUT }), writeId: "write-1" },
      ),
    );

    expect(screen.getByText("end.unverified")).toBeTruthy();
    expect(screen.getByText("end.notRecorded")).toBeTruthy();
    expect(screen.queryByText("end.unrecorded")).toBeNull();
    expect(screen.getByText("end.retryReport")).toBeTruthy();
    expect(screen.getByText("end.writeAgain")).toBeTruthy();
  });

  it("still offers to write again a write in doubt whose report was refused for good", () => {
    renderEnd(
      endedWith(
        { kind: "unrecorded", refusal: { kind: "forbidden" }, reach: "partlyWritten" },
        { ...writtenOn(CALIBRATION, PARTLY), writeId: "write-1" },
      ),
    );

    expect(screen.getByText("end.partlyWritten")).toBeTruthy();
    expect(screen.queryByText("end.retryReport")).toBeNull();
    expect(screen.getByText("end.writeAgain")).toBeTruthy();
  });

  it("offers to write a calibration verified only in part again, and says so block by block", () => {
    renderEnd(endedWith({ kind: "partlyWritten" }, writtenOn(CALIBRATION, PARTLY)));

    expect(screen.getByText("end.partlyWritten")).toBeTruthy();
    expect(screen.getByText("end.writeAgain")).toBeTruthy();
    expect(screen.getByText('end.blockVerified {"block":"par"}')).toBeTruthy();
    expect(screen.getByText('end.blockNotVerified {"block":"spec"}')).toBeTruthy();
    expect(screen.getByText("read back 0.9")).toBeTruthy();
    expect(screen.queryByText("end.written")).toBeNull();
  });

  it.each(["putBack", "notPutBack"] as const)(
    "says that a failed block's earlier values were %s",
    (earlierValues) => {
      const failed = { ...PARTLY, spec: { ...PARTLY.spec, earlierValues } };
      renderEnd(endedWith({ kind: "partlyWritten" }, writtenOn(CALIBRATION, failed)));

      expect(screen.getByText(`end.earlierValues.${earlierValues}`)).toBeTruthy();
    },
  );

  it("lists what all writes together left, as the end does, when the last one could not read a block", () => {
    const unread = {
      verified: false,
      isUnchanged: true,
      error: "no answer",
      exchanges: [{ command: "get_cal_par", reply: null, error: "no answer" }],
    };
    const outcomeOf = (results: CalibrationWriteResults) => ({
      results,
      postInfo: undefined,
      verification: undefined,
    });
    const first = { ...INITIAL_SESSION, calibration: CALIBRATION };
    const second = { ...first, ...writeRecorded(first, outcomeOf(PARTLY)) };

    renderEnd({
      ...second,
      ...writeRecorded(second, outcomeOf({ par: unread, spec: VERIFIED })),
    });

    expect(screen.getByText("end.written")).toBeTruthy();
    expect(screen.getByText('end.blockVerified {"block":"par"}')).toBeTruthy();
    expect(screen.getByText('end.blockVerified {"block":"spec"}')).toBeTruthy();
    expect(screen.queryByText(/end.blockNotVerified/)).toBeNull();
  });

  it("names a block on the sensor that was replaced since, and never says the run is written", () => {
    renderEnd(
      endedWith(
        { kind: "replaced", reach: "written" },
        writtenOn(PAR_REPLACED, { par: VERIFIED, spec: VERIFIED }),
      ),
    );

    expect(screen.getByText('end.replaced {"count":1,"blocks":"par"}')).toBeTruthy();
    expect(screen.queryByText("end.written")).toBeNull();
    expect(screen.queryByText("end.writeAgain")).toBeNull();
  });

  it("still warns of a block in force that may be on the sensor in part beside a replaced one", () => {
    renderEnd(
      endedWith({ kind: "replaced", reach: "unverified" }, writtenOn(PAR_REPLACED, PARTLY)),
    );

    expect(screen.getByText('end.replaced {"count":1,"blocks":"par"}')).toBeTruthy();
    expect(screen.getByText("end.unverified")).toBeTruthy();
    expect(screen.getByText("end.writeAgain")).toBeTruthy();
  });

  it("names a block it left out because it had been replaced by then", () => {
    renderEnd(endedWith({ kind: "written" }, writtenOn(PAR_REPLACED, { spec: VERIFIED })));

    expect(screen.getByText("end.written")).toBeTruthy();
    expect(screen.getByText('confirm.replaced {"count":1,"blocks":"par"}')).toBeTruthy();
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
    expect(screen.queryByText("end.retrySubmit")).toBeNull();
  });

  it("offers to record again a write the server did not record, under the same write id", () => {
    const { onRetryReport } = renderEnd(
      endedWith(
        { kind: "unrecorded", refusal: { kind: "unreachable" }, reach: "written" },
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
          reach: "written",
          refusal: {
            kind: "reason",
            reason: {
              code: "CALIBRATION_SUPERSEDED",
              details: { supersededAt: "2026-12-02T00:00:00.000Z" },
            },
          },
        },
        { ...writtenOn(CALIBRATION, { par: VERIFIED }), writeId: "write-1" },
      ),
    );

    expect(screen.getByText("end.unrecorded")).toBeTruthy();
    expect(screen.getByText('end.replaced {"count":1,"blocks":"par"}')).toBeTruthy();
    expect(screen.queryByText("end.retryReport")).toBeNull();
  });

  it("offers to send kept readings again when recording the run failed", () => {
    const { onRetrySubmit } = renderEnd(
      endedWith(
        { kind: "unsubmitted", refusal: { kind: "unreachable" } },
        {
          readings: {
            payload: { dark: [{ par_raw: 0.4 }] },
            skipped: [],
            preInfo: {},
            reportedSerial: undefined,
          },
        },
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
