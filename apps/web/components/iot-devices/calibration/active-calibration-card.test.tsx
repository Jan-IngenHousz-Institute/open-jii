import { createActiveCalibrationBlock, createActiveDeviceCalibration } from "@/test/factories";
import { render, screen } from "@/test/test-utils";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { OutdatedCalibrationBlock } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { ActiveCalibrationCard } from "./active-calibration-card";

describe("ActiveCalibrationCard", () => {
  it("says so when the device was never calibrated", () => {
    render(
      <ActiveCalibrationCard
        calibration={null}
        isLoading={false}
        isError={false}
        recalibration={null}
      />,
    );

    expect(screen.getByText("iot.calibration.active.none")).toBeInTheDocument();
  });

  it("shows the coefficients in force and that they reached the device", () => {
    render(
      <ActiveCalibrationCard
        calibration={createActiveDeviceCalibration({
          blocks: {
            par: createActiveCalibrationBlock({
              coefficients: { slope: 0.96, intercept: -1.08 },
              calibrationId: "33333333-3333-4333-8333-333333333333",
              runId: "44444444-4444-4444-8444-444444444444",
              validFrom: "2026-09-01T10:05:00.000Z",
              writtenToDeviceAt: "2026-09-01T10:06:00.000Z",
              writeResult: { verified: true },
            }),
          },
        })}
        isLoading={false}
        isError={false}
        recalibration={null}
      />,
    );

    expect(screen.getByText("iot.calibration.active.written")).toBeInTheDocument();
    expect(screen.getByText("0.96")).toBeInTheDocument();
    expect(screen.getByText("-1.08")).toBeInTheDocument();
  });

  // Approved on record is not the same as on the device, and the card must not
  // let the two read alike.
  it("flags a calibration that is approved but not yet on the device", () => {
    render(
      <ActiveCalibrationCard
        calibration={createActiveDeviceCalibration()}
        isLoading={false}
        isError={false}
        recalibration={null}
      />,
    );

    expect(screen.getByText("iot.calibration.active.notWritten")).toBeInTheDocument();
  });

  // Two bench procedures can calibrate different parts of one device, so the card must
  // say which session each block came from rather than implying they share one.
  it("shows each block with the session that set it", () => {
    render(
      <ActiveCalibrationCard
        calibration={createActiveDeviceCalibration({
          blocks: {
            par: createActiveCalibrationBlock({
              coefficients: { slope: 0.99 },
              calibrationId: "33333333-3333-4333-8333-333333333333",
              runId: "44444444-4444-4444-8444-444444444444",
              validFrom: "2026-09-10T09:00:00.000Z",
              writtenToDeviceAt: "2026-09-10T09:01:00.000Z",
              writeResult: { verified: true },
            }),
            spec: createActiveCalibrationBlock({
              coefficients: { channel_coefficients: [1.5, 2.5] },
              calibrationId: "55555555-5555-4555-8555-555555555555",
              runId: "66666666-6666-4666-8666-666666666666",
              validFrom: "2026-01-04T09:00:00.000Z",
              writtenToDeviceAt: null,
              writeResult: null,
            }),
          },
        })}
        isLoading={false}
        isError={false}
        recalibration={null}
      />,
    );

    expect(screen.getByText("par")).toBeInTheDocument();
    expect(screen.getByText("spec")).toBeInTheDocument();
    expect(screen.getByText("0.99")).toBeInTheDocument();
    expect(screen.getByText("[1.5, 2.5]")).toBeInTheDocument();
    // One reached the device, the other never did.
    expect(screen.getByText("iot.calibration.active.written")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.active.notWritten")).toBeInTheDocument();
  });

  // A write can confirm one block and fail another; each block reads its own outcome.
  it("shows a confirmed block as written beside a failed one as not confirmed", () => {
    render(
      <ActiveCalibrationCard
        calibration={createActiveDeviceCalibration({
          blocks: {
            par: createActiveCalibrationBlock({
              coefficients: { slope: 0.96 },
              calibrationId: "33333333-3333-4333-8333-333333333333",
              runId: "44444444-4444-4444-8444-444444444444",
              validFrom: "2026-09-01T10:05:00.000Z",
              writtenToDeviceAt: "2026-09-01T10:06:00.000Z",
              writeResult: { verified: true },
            }),
            led: createActiveCalibrationBlock({
              coefficients: { act: 0.24 },
              calibrationId: "33333333-3333-4333-8333-333333333333",
              runId: "44444444-4444-4444-8444-444444444444",
              validFrom: "2026-09-01T10:05:00.000Z",
              writtenToDeviceAt: null,
              writeResult: { verified: false, error: "readback disagreed" },
            }),
          },
        })}
        isLoading={false}
        isError={false}
        recalibration={null}
      />,
    );

    expect(screen.getByText("iot.calibration.active.written")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.active.unconfirmed")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.active.notWritten")).toBeNull();
  });

  it("shows a load failure as an error rather than as never calibrated", () => {
    render(
      <ActiveCalibrationCard
        calibration={undefined}
        isLoading={false}
        isError
        recalibration={null}
      />,
    );

    expect(screen.getByText("iot.calibration.loadError")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.active.none")).toBeNull();
  });

  describe("on firmware a calibration was not made for", () => {
    const RUN_ID = "44444444-4444-4444-8444-444444444444";

    function outdated(overrides: Partial<OutdatedCalibrationBlock> = {}): OutdatedCalibrationBlock {
      return {
        name: "par",
        runId: RUN_ID,
        madeFor: { minFirmwareVersion: "1.03", maxFirmwareVersion: "1.05" },
        isLastVerified: false,
        isWriteEnough: false,
        ...overrides,
      };
    }

    function renderCard(
      blocks: OutdatedCalibrationBlock[],
      actions: { onCalibrate?: () => void; onOpenRun?: (runId: string) => void } = {},
    ) {
      return render(
        <ActiveCalibrationCard
          calibration={createActiveDeviceCalibration({
            blocks: {
              par: createActiveCalibrationBlock({ writtenToDeviceAt: "2026-09-01T10:06:00.000Z" }),
              spec: createActiveCalibrationBlock({ coefficients: { channel: 1.5 } }),
            },
          })}
          isLoading={false}
          isError={false}
          recalibration={{ kind: "judged", firmware: "1.06", blocks }}
          {...actions}
        />,
      );
    }

    it("marks the block beside its write state and says why, and leaves the others alone", () => {
      renderCard([outdated()]);

      expect(screen.getByText("iot.calibration.recalibration.needed").previousSibling).toBe(
        screen.getByText("iot.calibration.active.written"),
      );
      expect(
        screen.getByText("iot.calibration.recalibration.reason:1.06:errors.firmwareRange.between"),
      ).toBeInTheDocument();
    });

    it("says when it is the calibration last verified on the unit that no longer fits", () => {
      renderCard([outdated({ isLastVerified: true })]);

      expect(
        screen.getByText(/^iot\.calibration\.recalibration\.reasonLastVerified:1\.06/),
      ).toBeInTheDocument();
    });

    it("offers a new run to someone who may calibrate, and nothing to a viewer", async () => {
      const onCalibrate = vi.fn();
      const { unmount } = renderCard([outdated()], { onCalibrate, onOpenRun: vi.fn() });

      expect(screen.getAllByRole("button")).toHaveLength(1);
      await userEvent.click(
        screen.getByRole("button", { name: "iot.calibration.recalibration.recalibrate" }),
      );
      expect(onCalibrate).toHaveBeenCalledTimes(1);
      unmount();

      renderCard([outdated()]);
      expect(screen.getByText("iot.calibration.recalibration.needed")).toBeInTheDocument();
      expect(screen.queryByRole("button")).toBeNull();
    });

    it("leads to the approved session when writing it is enough", async () => {
      const onOpenRun = vi.fn();
      renderCard([outdated({ isLastVerified: true, isWriteEnough: true })], {
        onCalibrate: vi.fn(),
        onOpenRun,
      });

      expect(screen.getAllByRole("button")).toHaveLength(1);
      await userEvent.click(
        screen.getByRole("button", { name: "iot.calibration.recalibration.openRun" }),
      );
      expect(onOpenRun).toHaveBeenCalledWith(RUN_ID);
    });

    it("marks nothing when every calibration fits", () => {
      renderCard([], { onCalibrate: vi.fn() });

      expect(screen.queryByText("iot.calibration.recalibration.needed")).toBeNull();
      expect(screen.queryByText("iot.calibration.recalibration.unread")).toBeNull();
      expect(screen.queryByRole("button")).toBeNull();
    });
  });
});
