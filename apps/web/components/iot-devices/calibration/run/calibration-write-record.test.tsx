import { createDeviceCalibration, createUserProfileResponse } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { CalibrationWriteRecord } from "./calibration-write-record";

const OPERATOR_ID = "55555555-5555-4555-8555-555555555555";
const FIRST_REPORT = "2026-09-01T10:06:00.000Z";
const SECOND_REPORT = "2026-09-01T10:20:00.000Z";
const TWO_BLOCKS = {
  par: { coefficients: { slope: 0.96 } },
  led: { coefficients: { gain: 0.8 } },
};

function write(id: string, reportedAt: string, overrides = {}) {
  return {
    id,
    reportedAt,
    reportedBy: OPERATOR_ID,
    reportedSerial: null,
    results: { par: { verified: true } },
    exchanges: null,
    ...overrides,
  };
}

const WRITTEN = {
  writtenToDeviceAt: "2026-09-01T10:06:00.000Z",
  writeResults: { par: { verified: true } },
};

describe("CalibrationWriteRecord", () => {
  it("names the serial the written unit reported", () => {
    render(
      <CalibrationWriteRecord
        applied={createDeviceCalibration({ ...WRITTEN, writtenSerial: "a4cf12aa93b0" })}
      />,
    );

    expect(screen.getByText("iot.calibration.run.writtenSerial")).toBeInTheDocument();
    expect(screen.getByText("a4cf12aa93b0")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.run.writtenSerialNone")).toBeNull();
  });

  it("says the written unit reported none", () => {
    render(<CalibrationWriteRecord applied={createDeviceCalibration({ ...WRITTEN })} />);

    expect(screen.getByText("iot.calibration.run.writtenSerialNone")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.run.writtenSerial")).toBeNull();
  });

  it("says nothing about a unit before anything was written", () => {
    render(<CalibrationWriteRecord applied={createDeviceCalibration()} />);

    expect(screen.getByText("iot.calibration.run.writeNever")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.run.writtenSerialNone")).toBeNull();
  });

  it("lists each report oldest first with who reported it, the serial and each block's result", async () => {
    server.mount(contract.users.getUserProfile, {
      body: createUserProfileResponse({ firstName: "Ada", lastName: "Lovelace" }),
    });

    render(
      <CalibrationWriteRecord
        applied={createDeviceCalibration({
          blocks: TWO_BLOCKS,
          writes: [
            write("66666666-6666-4666-8666-666666666661", FIRST_REPORT, {
              results: {
                par: { verified: true },
                led: { verified: false, error: "readback was 1.0000" },
              },
            }),
            write("66666666-6666-4666-8666-666666666662", SECOND_REPORT, {
              reportedSerial: "a4cf12aa93b0",
              results: { led: { verified: true } },
            }),
          ],
          blockWrittenAt: { par: FIRST_REPORT, led: SECOND_REPORT },
          writtenToDeviceAt: SECOND_REPORT,
          writtenSerial: "a4cf12aa93b0",
        })}
      />,
    );

    expect(screen.getByText("iot.calibration.run.reportsTitle")).toBeInTheDocument();
    expect(await screen.findAllByText("iot.calibration.run.reportedBy")).toHaveLength(2);
    expect(screen.getByText("iot.calibration.run.reportSerialNone")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.run.reportSerial")).toBeInTheDocument();
    expect(screen.getByText("readback was 1.0000")).toBeInTheDocument();
    expect(screen.getAllByText("iot.calibration.write.verified")).toHaveLength(2);
    expect(screen.getAllByText("iot.calibration.write.failed")).toHaveLength(1);
  });

  // A block keeps the time of the first report that confirmed it.
  it("gives a block written in a later report its own time", () => {
    render(
      <CalibrationWriteRecord
        applied={createDeviceCalibration({
          blocks: TWO_BLOCKS,
          writes: [
            write("66666666-6666-4666-8666-666666666661", FIRST_REPORT, {
              reportedBy: null,
              results: { par: { verified: true }, led: { verified: false } },
            }),
            write("66666666-6666-4666-8666-666666666662", SECOND_REPORT, {
              reportedBy: null,
              results: { led: { verified: true } },
            }),
          ],
          blockWrittenAt: { par: FIRST_REPORT, led: SECOND_REPORT },
          writtenToDeviceAt: SECOND_REPORT,
        })}
      />,
    );

    expect(screen.getAllByText("iot.calibration.run.blockWritten")).toHaveLength(2);
    expect(screen.queryByText("iot.calibration.run.blockUnwritten")).toBeNull();
  });

  it("says a block no report has confirmed is not written, and the session is not either", () => {
    render(
      <CalibrationWriteRecord
        applied={createDeviceCalibration({
          blocks: TWO_BLOCKS,
          writes: [
            write("66666666-6666-4666-8666-666666666661", FIRST_REPORT, {
              reportedBy: null,
              results: { par: { verified: true }, led: { verified: false } },
            }),
          ],
          blockWrittenAt: { par: FIRST_REPORT, led: null },
        })}
      />,
    );

    expect(screen.getByText("iot.calibration.run.writeIncomplete")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.run.writeNever")).toBeNull();
    expect(screen.getAllByText("iot.calibration.run.blockWritten")).toHaveLength(1);
    expect(screen.getAllByText("iot.calibration.run.blockUnwritten")).toHaveLength(1);
  });

  // Writes recorded before reports named a person are carried over with nobody on them.
  it("names nobody on a report that recorded no person", () => {
    const profile = server.mount(contract.users.getUserProfile, {
      body: createUserProfileResponse(),
    });

    render(
      <CalibrationWriteRecord
        applied={createDeviceCalibration({
          writes: [
            write("66666666-6666-4666-8666-666666666661", FIRST_REPORT, { reportedBy: null }),
          ],
          blockWrittenAt: { par: FIRST_REPORT },
          writtenToDeviceAt: FIRST_REPORT,
        })}
      />,
    );

    expect(screen.getByText("iot.calibration.run.reportedAt")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.run.reportedBy")).toBeNull();
    expect(profile.called).toBe(false);
  });

  it("says a later approval replaced a superseded calibration", () => {
    render(
      <CalibrationWriteRecord
        applied={createDeviceCalibration({ supersededAt: "2026-09-02T08:00:00.000Z" })}
      />,
    );

    expect(screen.getByText("iot.calibration.run.superseded")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.run.writeNever")).toBeInTheDocument();
  });

  it("says nothing about a replacement while the calibration is in force", () => {
    render(<CalibrationWriteRecord applied={createDeviceCalibration()} />);

    expect(screen.queryByText("iot.calibration.run.superseded")).toBeNull();
  });
});
