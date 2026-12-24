import { createDeviceCalibration, createUserProfileResponse } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, within } from "@/test/test-utils";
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
    reportedByName: "Ada Bench",
    reportedSerial: null,
    results: { par: { verified: true } },
    exchanges: null,
    ...overrides,
  };
}

const REPORTED_BY = /^iot\.calibration\.run\.reportedBy:/;

/** A MiniPAR's write of its gain: the echo, then the read-back. */
const PAR_EXCHANGES = [
  { command: "set_par_gain,0.96", reply: "ok" },
  { command: "get_par_gain", reply: "0.9600" },
];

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

  it("says the write is verified once every block verified", () => {
    render(
      <CalibrationWriteRecord
        applied={createDeviceCalibration({
          ...WRITTEN,
          writes: [write("66666666-6666-4666-8666-666666666661", FIRST_REPORT)],
          blockWrittenAt: { par: FIRST_REPORT },
        })}
      />,
    );

    expect(screen.getByText("iot.calibration.run.writtenAt")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.run.blockWritten")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.run.writeIncomplete")).toBeNull();
  });

  it("reads a failed write as not completed", () => {
    render(
      <CalibrationWriteRecord
        applied={createDeviceCalibration({
          writes: [
            write("66666666-6666-4666-8666-666666666661", FIRST_REPORT, {
              results: { par: { verified: false, error: "readback was 1.0000" } },
            }),
          ],
          blockWrittenAt: { par: null },
        })}
      />,
    );

    expect(screen.getByText("iot.calibration.run.writeIncomplete")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.run.blockUnwritten")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.write.failed")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.run.writtenAt")).toBeNull();
  });

  it("lists each report oldest first with who reported it, the serial and each block's result", () => {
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
    expect(screen.getAllByText(REPORTED_BY)).toHaveLength(2);
    expect(screen.getByText("iot.calibration.run.reportSerialNone")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.run.reportSerial")).toBeInTheDocument();
    expect(screen.getByText("readback was 1.0000")).toBeInTheDocument();
    expect(screen.getAllByText("iot.calibration.write.verified")).toHaveLength(2);
    expect(screen.getAllByText("iot.calibration.write.failed")).toHaveLength(1);
  });

  // The name comes with the write log, so a reader who may not read profiles still sees it.
  it("names whoever reported the write without asking for their profile", () => {
    const profile = server.mount(contract.users.getUserProfile, {
      body: createUserProfileResponse(),
    });

    render(
      <CalibrationWriteRecord
        applied={createDeviceCalibration({
          writes: [write("66666666-6666-4666-8666-666666666661", FIRST_REPORT)],
          blockWrittenAt: { par: FIRST_REPORT },
          writtenToDeviceAt: FIRST_REPORT,
        })}
      />,
    );

    expect(screen.getByText(REPORTED_BY)).toHaveTextContent(/:Ada Bench$/);
    expect(profile.called).toBe(false);
  });

  it("falls back to an unnamed account when the reporter has no name", () => {
    render(
      <CalibrationWriteRecord
        applied={createDeviceCalibration({
          writes: [
            write("66666666-6666-4666-8666-666666666661", FIRST_REPORT, { reportedByName: null }),
          ],
          blockWrittenAt: { par: FIRST_REPORT },
          writtenToDeviceAt: FIRST_REPORT,
        })}
      />,
    );

    expect(screen.getByText(REPORTED_BY)).toHaveTextContent(/:common\.unnamedAccount$/);
    expect(screen.queryByText(OPERATOR_ID, { exact: false })).toBeNull();
  });

  it("lists each block's commands and what the unit answered, in order", () => {
    render(
      <CalibrationWriteRecord
        applied={createDeviceCalibration({
          ...WRITTEN,
          writes: [
            write("66666666-6666-4666-8666-666666666661", FIRST_REPORT, {
              exchanges: { par: PAR_EXCHANGES },
            }),
          ],
          blockWrittenAt: { par: FIRST_REPORT },
        })}
      />,
    );

    const transcript = screen.getByRole("list", { name: "iot.calibration.run.exchangesTitle" });
    expect(
      within(transcript)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["set_par_gain,0.96ok", "get_par_gain0.9600"]);
  });

  it("shows a refused command's error, a command the unit did not answer, and a cut reply", () => {
    render(
      <CalibrationWriteRecord
        applied={createDeviceCalibration({
          writes: [
            write("66666666-6666-4666-8666-666666666661", FIRST_REPORT, {
              results: { par: { verified: false } },
              exchanges: {
                par: [
                  { command: "set_spec, 1.1893", reply: null },
                  { command: "reboot", reply: "rst:0x1 boot:0x13", cut: true },
                  { command: "set_act, 0.8", reply: null, error: "Ambit refused set_act: range" },
                ],
              },
            }),
          ],
          blockWrittenAt: { par: null },
        })}
      />,
    );

    const items = within(
      screen.getByRole("list", { name: "iot.calibration.run.exchangesTitle" }),
    ).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("iot.calibration.run.exchangeNoReply");
    expect(items[1]).toHaveTextContent("rst:0x1 boot:0x13");
    expect(items[1]).toHaveTextContent("iot.calibration.run.exchangeCut");
    expect(items[2]).toHaveTextContent("Ambit refused set_act: range");
    expect(items[2]).not.toHaveTextContent("iot.calibration.run.exchangeNoReply");
  });

  // An Ambit's read-back is its whole boot dump, up to the contract's 16,384 characters.
  it("keeps a long read-back inside a bounded block that scrolls", () => {
    render(
      <CalibrationWriteRecord
        applied={createDeviceCalibration({
          ...WRITTEN,
          writes: [
            write("66666666-6666-4666-8666-666666666661", FIRST_REPORT, {
              exchanges: { par: [{ command: "reboot", reply: "FW: 1.1.4\n".repeat(1_600) }] },
            }),
          ],
          blockWrittenAt: { par: FIRST_REPORT },
        })}
      />,
    );

    const transcript = screen.getByRole("list", { name: "iot.calibration.run.exchangesTitle" });
    expect(transcript).toHaveClass("max-h-64", "overflow-auto", "font-mono");
  });

  it("says the commands were not recorded for a write from before they were kept", () => {
    render(
      <CalibrationWriteRecord
        applied={createDeviceCalibration({
          ...WRITTEN,
          writes: [write("66666666-6666-4666-8666-666666666661", FIRST_REPORT)],
          blockWrittenAt: { par: FIRST_REPORT },
        })}
      />,
    );

    expect(screen.getByText("iot.calibration.run.exchangesUnrecorded")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.run.exchangesNone")).toBeNull();
    expect(screen.queryByRole("list", { name: "iot.calibration.run.exchangesTitle" })).toBeNull();
  });

  it("says no command was sent for a block that sent none", () => {
    render(
      <CalibrationWriteRecord
        applied={createDeviceCalibration({
          writes: [
            write("66666666-6666-4666-8666-666666666661", FIRST_REPORT, {
              results: { par: { verified: false, error: "No writer for par" } },
              exchanges: { par: [] },
            }),
          ],
          blockWrittenAt: { par: null },
        })}
      />,
    );

    expect(screen.getByText("iot.calibration.run.exchangesNone")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.run.exchangesUnrecorded")).toBeNull();
  });

  // A block keeps the time of the first report that verified it.
  it("gives a block written in a later report its own time", () => {
    render(
      <CalibrationWriteRecord
        applied={createDeviceCalibration({
          blocks: TWO_BLOCKS,
          writes: [
            write("66666666-6666-4666-8666-666666666661", FIRST_REPORT, {
              results: { par: { verified: true }, led: { verified: false } },
            }),
            write("66666666-6666-4666-8666-666666666662", SECOND_REPORT, {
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

  it("reads a partial write as not completed, with the block no report verified", () => {
    render(
      <CalibrationWriteRecord
        applied={createDeviceCalibration({
          blocks: TWO_BLOCKS,
          writes: [
            write("66666666-6666-4666-8666-666666666661", FIRST_REPORT, {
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
    render(
      <CalibrationWriteRecord
        applied={createDeviceCalibration({
          writes: [
            write("66666666-6666-4666-8666-666666666661", FIRST_REPORT, {
              reportedBy: null,
              reportedByName: null,
            }),
          ],
          blockWrittenAt: { par: FIRST_REPORT },
          writtenToDeviceAt: FIRST_REPORT,
        })}
      />,
    );

    expect(screen.getByText("iot.calibration.run.reportedAt")).toBeInTheDocument();
    expect(screen.queryByText(REPORTED_BY)).toBeNull();
  });

  it("says an entry carried over from before the log kept no serial and no time per block", () => {
    render(
      <CalibrationWriteRecord
        applied={createDeviceCalibration({
          writes: [
            write("66666666-6666-4666-8666-666666666661", FIRST_REPORT, {
              reportedBy: null,
              reportedByName: null,
            }),
          ],
          blockWrittenAt: { par: FIRST_REPORT },
          writtenToDeviceAt: FIRST_REPORT,
        })}
      />,
    );

    expect(screen.getByText("iot.calibration.run.writtenSerialNotKept")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.run.blockWrittenTimeNotKept")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.run.reportSerialNotKept")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.run.writtenSerialNone")).toBeNull();
    expect(screen.queryByText("iot.calibration.run.reportSerialNone")).toBeNull();
    expect(screen.queryByText("iot.calibration.run.blockWritten")).toBeNull();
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

  it("dates each block a later approval replaced, and lists the ones left", () => {
    render(
      <CalibrationWriteRecord
        applied={createDeviceCalibration({
          blocks: TWO_BLOCKS,
          blockSupersededAt: { par: "2026-09-02T08:00:00.000Z", led: null },
          blockWrittenAt: { par: null, led: null },
        })}
      />,
    );

    const [par, led] = screen.getAllByRole("listitem");
    expect(within(par).getByText("iot.calibration.run.blockUnwrittenInForce")).toBeInTheDocument();
    expect(within(par).getByText("iot.calibration.run.blockReplaced")).toBeInTheDocument();
    expect(within(led).getByText("iot.calibration.run.blockUnwritten")).toBeInTheDocument();
    expect(within(led).queryByText("iot.calibration.run.blockReplaced")).toBeNull();
  });

  // Written once the blocks in force verified, which is less than every block it applied.
  it("does not claim every block verified when a replaced one never did", () => {
    render(
      <CalibrationWriteRecord
        applied={createDeviceCalibration({
          ...WRITTEN,
          blocks: TWO_BLOCKS,
          blockSupersededAt: { par: null, led: "2026-09-02T08:00:00.000Z" },
          writes: [write("66666666-6666-4666-8666-666666666661", FIRST_REPORT)],
          blockWrittenAt: { par: FIRST_REPORT, led: null },
        })}
      />,
    );

    expect(screen.getByText("iot.calibration.run.writtenAtRest")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.run.writtenAt")).toBeNull();
  });

  it("says a block verified only after it was replaced was not verified while in force", () => {
    render(
      <CalibrationWriteRecord
        applied={createDeviceCalibration({
          ...WRITTEN,
          blocks: TWO_BLOCKS,
          blockSupersededAt: { par: null, led: "2026-09-01T10:10:00.000Z" },
          writes: [
            write("66666666-6666-4666-8666-666666666661", FIRST_REPORT),
            write("66666666-6666-4666-8666-666666666662", SECOND_REPORT, {
              results: { par: { verified: true }, led: { verified: true } },
            }),
          ],
          blockWrittenAt: { par: FIRST_REPORT, led: null },
        })}
      />,
    );

    expect(screen.getByText("iot.calibration.run.writtenAtRest")).toBeInTheDocument();
    const [, led] = screen.getAllByRole("listitem");
    expect(within(led).getByText("iot.calibration.run.blockUnwrittenInForce")).toBeInTheDocument();
    expect(within(led).getByText("iot.calibration.run.blockReplaced")).toBeInTheDocument();
  });

  it("says nothing about a replacement while the calibration is in force", () => {
    render(<CalibrationWriteRecord applied={createDeviceCalibration()} />);

    expect(screen.queryByText("iot.calibration.run.superseded")).toBeNull();
  });
});
