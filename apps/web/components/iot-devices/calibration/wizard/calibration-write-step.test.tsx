import { createDeviceCalibration } from "@/test/factories";
import { render, screen } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { CalibrationWriteStep } from "./calibration-write-step";

function renderStep(overrides: Partial<Parameters<typeof CalibrationWriteStep>[0]> = {}) {
  const props: Parameters<typeof CalibrationWriteStep>[0] = {
    applied: createDeviceCalibration(),
    canWrite: true,
    results: null,
    mayHoldPart: false,
    canWriteAgain: false,
    error: null,
    reportError: null,
    leftOut: [],
    isDisconnected: false,
    registeredSerial: "A4:CF:12:AA:93:B0",
    unit: undefined,
    refusal: null,
    verifyEvents: [],
    isVerifying: false,
    verification: null,
    checkFailure: null,
    ...overrides,
  };
  render(<CalibrationWriteStep {...props} />);
  return props;
}

describe("CalibrationWriteStep", () => {
  // What is about to reach the hardware is on screen before the operator sends it, and each
  // coefficient is readable on its own rather than run together into one line.
  it("lists each block and its coefficients before anything has been written", () => {
    renderStep();

    expect(screen.getByText("par")).toBeInTheDocument();
    expect(screen.getByText("slope")).toBeInTheDocument();
    expect(screen.getByText("0.96")).toBeInTheDocument();
    expect(screen.getByText("intercept")).toBeInTheDocument();
    expect(screen.getByText("-1.08")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.write.pending")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.write.verified")).toBeNull();
  });

  it("reports each block as confirmed or not once written", () => {
    renderStep({
      results: {
        par: { verified: false, error: 'Device did not confirm "par.intercept"' },
      },
    });

    expect(screen.getByText("iot.calibration.write.failed")).toBeInTheDocument();
    expect(screen.getByText(/did not confirm "par.intercept"/)).toBeInTheDocument();
  });

  it.each(["putBack", "notPutBack"] as const)(
    "says above the driver's text that the earlier values were %s",
    (earlierValues) => {
      renderStep({
        results: { par: { verified: false, error: "readback disagreed", earlierValues } },
      });

      const sentence = screen.getByText(`iot.calibration.write.earlierValues.${earlierValues}`);
      expect(sentence.nextElementSibling).toHaveTextContent("readback disagreed");
    },
  );

  // Nothing is rolled back, so an unconfirmed block may be half on the device.
  it("warns that an unconfirmed block may be partly written", () => {
    renderStep({
      results: { par: { verified: false, error: "readback disagreed" } },
      mayHoldPart: true,
    });

    expect(screen.getByText("iot.calibration.write.partial")).toBeInTheDocument();
  });

  it("says nothing about partial writes when no unconfirmed block was sent", () => {
    renderStep({
      results: {
        par: { verified: true },
        led: { verified: false, error: 'No writers for block "led"' },
      },
    });

    expect(screen.queryByText("iot.calibration.write.partial")).toBeNull();
  });

  it("leaves a replaced block out and says so", () => {
    renderStep({
      applied: createDeviceCalibration({
        blocks: { par: { coefficients: { slope: 0.96 } }, led: { coefficients: { act: 1 } } },
        blockSupersededAt: { par: null, led: "2026-09-02T08:00:00.000Z" },
      }),
      leftOut: ["led"],
    });

    expect(screen.getByText("par")).toBeInTheDocument();
    expect(screen.queryByText("led")).toBeNull();
    expect(screen.getByText("iot.calibration.write.replaced")).toBeInTheDocument();
  });

  it("says nothing about a replacement while every block is in force", () => {
    renderStep();

    expect(screen.queryByText("iot.calibration.write.replaced")).toBeNull();
  });

  // A block the write never reached stays listed without a verdict, rather than vanishing.
  it("lists every block, marking only the ones the write accounted for", () => {
    renderStep({
      applied: createDeviceCalibration({
        blocks: { par: { coefficients: { slope: 0.96 } }, led: { coefficients: { act: 1 } } },
      }),
      results: { par: { verified: true } },
    });

    expect(screen.getByText("par")).toBeInTheDocument();
    expect(screen.getByText("led")).toBeInTheDocument();
    expect(screen.getAllByText("iot.calibration.write.verified")).toHaveLength(1);
    // The block the write never reached is still listed, waiting rather than missing.
    expect(screen.getByText("iot.calibration.write.pending")).toBeInTheDocument();
  });

  // A family the package cannot drive yet is approved on record only, and the
  // step must say so rather than pretend to write.
  it("explains when the platform cannot write to this family", () => {
    renderStep({ canWrite: false });

    expect(screen.getByText("iot.calibration.write.unsupported")).toBeInTheDocument();
    expect(screen.queryByRole("listitem")).toBeNull();
  });

  // The procedure's check after the write is the operator's evidence the new
  // coefficients behave; it is shown beside the write results as it comes in.
  describe("the check after the write", () => {
    it("says nothing about a check when the procedure has none", () => {
      renderStep({ results: { par: { verified: true } } });

      expect(screen.queryByText("iot.calibration.write.verifyHeading")).toBeNull();
    });

    it("shows the check running", () => {
      renderStep({
        results: { par: { verified: true } },
        isVerifying: true,
        verifyEvents: [{ kind: "step", index: 0, total: 1, description: "Read par_check" }],
      });

      expect(screen.getByText("iot.calibration.write.verifying")).toBeInTheDocument();
    });

    it("tables what the device and the reference read afterwards", () => {
      renderStep({
        results: { par: { verified: true } },
        verification: { par_check: [{ par: 398.1, par_ref: 398.5 }] },
      });

      expect(screen.getByText("iot.calibration.write.verifyHeading")).toBeInTheDocument();
      // The same table the captured readings are shown in, so a column means the same
      // thing on both sides of the write.
      expect(screen.getByText("iot.calibration.review.seriesCaption")).toBeInTheDocument();
      expect(screen.getByText("398.1")).toBeInTheDocument();
      expect(screen.getByText("398.5")).toBeInTheDocument();
    });

    it("says why a check stopped early without retracting the write", () => {
      renderStep({
        results: { par: { verified: true } },
        checkFailure: {
          end: "failed",
          detail: {
            kind: "message",
            text: "Operator declined: Keep both sensors in the same light",
          },
        },
      });

      expect(screen.getByText("iot.calibration.write.checkEnded.failed")).toBeInTheDocument();
      expect(
        screen.getByText("Operator declined: Keep both sensors in the same light"),
      ).toBeInTheDocument();
      expect(screen.getByText("iot.calibration.write.verified")).toBeInTheDocument();
    });
  });

  // The coefficients are on the hardware by the time recording them can fail; the two
  // outcomes are separate, and the step says which one went wrong.
  it("reports a failed recording apart from the write it is reporting", () => {
    renderStep({
      results: { par: { verified: true } },
      reportError: { kind: "message", text: "Request failed with status 500" },
    });

    expect(screen.getByText("iot.calibration.write.reportFailed")).toBeInTheDocument();
    expect(screen.getByText("Request failed with status 500")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.write.verified")).toBeInTheDocument();
  });

  it("surfaces a failed write without losing what it says", () => {
    renderStep({
      results: { par: { verified: true } },
      error: "The device was written but the result could not be recorded.",
    });

    expect(screen.getByText(/could not be recorded/)).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.write.verified")).toBeInTheDocument();
  });

  // A port pulled between approving and writing leaves an enabled button that cannot work,
  // so the step names the reason before the operator presses it.
  it("says the device is gone while nothing has been written yet", () => {
    renderStep({ isDisconnected: true });

    expect(screen.getByText("iot.calibration.write.disconnected")).toBeInTheDocument();
  });

  it("stops saying so once the write has happened", () => {
    renderStep({ isDisconnected: true, results: { par: { verified: true } } });

    expect(screen.queryByText("iot.calibration.write.disconnected")).toBeNull();
  });

  describe("the unit on the port", () => {
    it("names the serial it reports beside the registered one", () => {
      renderStep({ unit: { kind: "match", serial: "a4cf12aa93b0" } });

      expect(screen.getByText("iot.calibration.write.registeredAs")).toBeInTheDocument();
      expect(screen.getByText("A4:CF:12:AA:93:B0")).toBeInTheDocument();
      expect(screen.getByText("iot.calibration.write.unitReports")).toHaveTextContent(
        "a4cf12aa93b0",
      );
      expect(screen.queryByText("iot.calibration.write.wrongUnit")).toBeNull();
    });

    it("says when the platform cannot read the unit's serial", () => {
      renderStep({ unit: { kind: "unnamed" } });

      expect(screen.getByText("iot.calibration.write.unitReportsNone")).toBeInTheDocument();
      expect(screen.queryByText("iot.calibration.write.wrongUnit")).toBeNull();
    });

    it("says a unit did not answer INFO for its serial, naming the firmware that does", () => {
      renderStep({
        unit: { kind: "unnamed" },
        isSerialUnanswered: true,
        namesSerialFirmware: true,
      });

      expect(screen.getByText("iot.calibration.write.serialUnanswered")).toBeInTheDocument();
      expect(screen.getByText("iot.calibration.write.ambitSerialFirmware")).toBeInTheDocument();
      expect(screen.queryByText("iot.calibration.write.unitReportsNone")).toBeNull();
    });

    it("says a unit asked when it connected did not report its serial, naming no firmware", () => {
      renderStep({ unit: { kind: "unnamed" }, isSerialUnanswered: true });

      expect(screen.getByText("iot.calibration.write.serialUnanswered")).toBeInTheDocument();
      expect(screen.queryByText("iot.calibration.write.ambitSerialFirmware")).toBeNull();
      expect(screen.queryByText("iot.calibration.write.unitReportsNone")).toBeNull();
    });

    it("refuses a unit that reports another serial, naming both", () => {
      const serials = { reported: "A4:CF:12:AA:93:B1", expected: "A4:CF:12:AA:93:B0" };
      renderStep({
        unit: { kind: "mismatch", ...serials },
        refusal: { kind: "wrongUnit", ...serials },
      });

      expect(screen.getByText("iot.calibration.write.wrongUnit")).toBeInTheDocument();
      expect(screen.getByText("A4:CF:12:AA:93:B1")).toBeInTheDocument();
    });

    it("says a unit cannot be checked against a registered serial that is not an address", () => {
      renderStep({
        unit: { kind: "uncomparable", serial: "A4:CF:12:6B:3E:01", expected: "MP-07" },
      });

      expect(screen.getByText("iot.calibration.write.unitReports")).toHaveTextContent(
        "A4:CF:12:6B:3E:01",
      );
      expect(screen.getByText("iot.calibration.write.uncomparable")).toBeInTheDocument();
      expect(screen.queryByText("iot.calibration.write.wrongUnit")).toBeNull();
    });

    it("says nothing about the unit with no port open", () => {
      renderStep({ unit: undefined });

      expect(screen.queryByText("iot.calibration.write.registeredAs")).toBeNull();
    });

    it("still names it, and a port pulled meanwhile, while it can be written again", () => {
      const cut = { par: { verified: false, error: "Driver not initialized" } };
      renderStep({
        unit: { kind: "match", serial: "a4cf12aa93b0" },
        results: cut,
        canWriteAgain: true,
      });
      expect(screen.getByText("iot.calibration.write.registeredAs")).toBeInTheDocument();

      renderStep({ isDisconnected: true, results: cut, canWriteAgain: true });
      expect(screen.getByText("iot.calibration.write.disconnected")).toBeInTheDocument();
    });

    it("stops naming it once the write has happened", () => {
      renderStep({
        unit: { kind: "match", serial: "a4cf12aa93b0" },
        results: { par: { verified: true } },
      });

      expect(screen.queryByText("iot.calibration.write.registeredAs")).toBeNull();
    });
  });
});
