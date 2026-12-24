import {
  createCalibrationDefinition,
  createCalibrationRunDetail,
  createDeviceCalibration,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, waitFor } from "@/test/test-utils";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import { toast } from "@repo/ui/hooks/use-toast";

import { CalibrationRunDetail } from "./calibration-run-detail";

// Plotly has no business in jsdom; each chart's own tests cover what it is given. Mocked at
// the wrapper, because that is where the dynamic import happens.
vi.mock("@/components/charts/scatter-chart", () => ({
  ScatterChart: () => <div data-testid="scatter" />,
}));

vi.mock("@/components/charts/bar-chart", () => ({
  BarChart: () => <div data-testid="bar" />,
}));

const RUN_ID = "22222222-2222-4222-8222-222222222222";
const DEVICE_ID = "11111111-1111-4111-8111-111111111111";

function renderDetail(onBack = vi.fn()) {
  render(
    <CalibrationRunDetail
      runId={RUN_ID}
      deviceId={DEVICE_ID}
      mayApprove={false}
      mayReject={false}
      onBack={onBack}
    />,
  );
  return onBack;
}

function renderManaged(onWriteToDevice = vi.fn()) {
  render(
    <CalibrationRunDetail
      runId={RUN_ID}
      deviceId={DEVICE_ID}
      mayApprove
      mayReject
      onBack={vi.fn()}
      onWriteToDevice={onWriteToDevice}
    />,
  );
  return onWriteToDevice;
}

describe("CalibrationRunDetail", () => {
  beforeEach(() => {
    server.mount(contract.iot.getCalibrationRun, {
      body: createCalibrationRunDetail({ id: RUN_ID, deviceId: DEVICE_ID }),
    });
    server.mount(contract.iot.getCalibrationDefinition, {
      body: createCalibrationDefinition({ name: "MiniPAR bench" }),
    });
    server.mount(contract.iot.listDeviceCalibrations, { body: [] });
  });

  it("shows the procedure, the coefficients and the readings the fit came from", async () => {
    renderDetail();

    expect(await screen.findByText("MiniPAR bench v1")).toBeInTheDocument();
    expect(await screen.findByText("0.96")).toBeInTheDocument();
    // The captured points, not just the fitted line.
    expect(await screen.findByText("209.5")).toBeInTheDocument();
    expect(screen.getByText("626.2")).toBeInTheDocument();
    // What this run replaced is not what the device holds today, so no coefficient is
    // shown as a change from anything.
    expect(screen.queryByText("iot.calibration.review.previousUnknown")).toBeNull();
  });

  // Approval and the write are separate events; a run can be approved on record with
  // nothing on the hardware.
  it("says so when approved coefficients never reached the device", async () => {
    server.mount(contract.iot.listDeviceCalibrations, {
      body: [createDeviceCalibration({ runId: RUN_ID, writtenToDeviceAt: null })],
    });

    renderDetail();

    expect(await screen.findByText("iot.calibration.run.writeNever")).toBeInTheDocument();
  });

  // The platform dates a write only once every block verified, yet the unit may hold part of it.
  it("shows a write that no block survived, rather than calling it never written", async () => {
    server.mount(contract.iot.listDeviceCalibrations, {
      body: [
        createDeviceCalibration({
          runId: RUN_ID,
          writtenToDeviceAt: null,
          writeResults: { par: { verified: false, error: "read back 0.91" } },
        }),
      ],
    });

    renderDetail();

    expect(await screen.findByText("read back 0.91")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.write.partial")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.run.writeNever")).toBeNull();
  });

  it("shows the write outcome and the check that followed it", async () => {
    server.mount(contract.iot.listDeviceCalibrations, {
      body: [
        createDeviceCalibration({
          runId: RUN_ID,
          writtenToDeviceAt: "2026-09-01T10:06:00.000Z",
          writeResults: { par: { verified: true } },
          verification: { par_check: [{ par: 200.4, par_ref: 200 }] },
        }),
      ],
    });

    renderDetail();

    expect(await screen.findByText("iot.calibration.write.verified")).toBeInTheDocument();
    expect(await screen.findByText("200.4")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.run.writeNever")).toBeNull();
  });

  // The device carries every calibration it has ever had; only this run's own write
  // says anything about this run.
  it("ignores a write that belongs to another session", async () => {
    server.mount(contract.iot.listDeviceCalibrations, {
      body: [
        createDeviceCalibration({
          runId: "33333333-3333-4333-8333-333333333333",
          writtenToDeviceAt: "2026-09-02T10:06:00.000Z",
          writeResults: { par: { verified: true } },
        }),
      ],
    });

    renderDetail();

    expect(await screen.findByText("MiniPAR bench v1")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.write.verified")).toBeNull();
    expect(screen.queryByText("iot.calibration.run.writeTitle")).toBeNull();
  });

  // Merging the two would let the state after the write hide what the device reported
  // before it, which is the pair a reviewer compares.
  it("keeps the device state before the session apart from the state after it", async () => {
    server.mount(contract.iot.getCalibrationRun, {
      body: createCalibrationRunDetail({
        id: RUN_ID,
        deviceId: DEVICE_ID,
        preInfo: { cal_par_slope: 1.234 },
        postInfo: { cal_par_slope: 5.678 },
      }),
    });

    renderDetail();

    expect(await screen.findByText("iot.calibration.run.infoBefore")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.run.infoAfter")).toBeInTheDocument();
    expect(screen.getByText("1.234")).toBeInTheDocument();
    expect(screen.getByText("5.678")).toBeInTheDocument();
  });

  it("shows the settings the run was started with", async () => {
    server.mount(contract.iot.getCalibrationRun, {
      body: createCalibrationRunDetail({
        id: RUN_ID,
        deviceId: DEVICE_ID,
        params: { lamp_output: 1500, fixture_id: "FX-07" },
      }),
    });

    renderDetail();

    expect(await screen.findByText("iot.calibration.run.runSettings")).toBeInTheDocument();
    expect(screen.getByText("lamp_output")).toBeInTheDocument();
    expect(screen.getByText("1500")).toBeInTheDocument();
    expect(screen.getByText("fixture_id")).toBeInTheDocument();
    expect(screen.getByText("FX-07")).toBeInTheDocument();
  });

  it.each([
    ["no settings", null],
    ["an empty settings object", {}],
  ])("shows no settings section for a run started with %s", async (_label, params) => {
    server.mount(contract.iot.getCalibrationRun, {
      body: createCalibrationRunDetail({ id: RUN_ID, deviceId: DEVICE_ID, params }),
    });

    renderDetail();

    expect(await screen.findByText("MiniPAR bench v1")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.run.runSettings")).toBeNull();
  });

  it("returns to the list", async () => {
    const onBack = renderDetail();

    await userEvent.click(await screen.findByRole("button", { name: "iot.calibration.run.back" }));

    expect(onBack).toHaveBeenCalledOnce();
  });

  it("reports a session it could not load", async () => {
    server.mount(contract.iot.getCalibrationRun, { status: 500 });

    renderDetail();

    expect(await screen.findByText("iot.calibration.loadError")).toBeInTheDocument();
  });

  // An optional step the bench could not run leaves a series missing from the readings,
  // which on its own says nothing about whether that was the plan.
  it("names the steps the bench skipped and why", async () => {
    server.mount(contract.iot.getCalibrationRun, {
      body: createCalibrationRunDetail({
        id: RUN_ID,
        deviceId: DEVICE_ID,
        skippedSeries: [
          { series: "stray_light", reason: 'instrument "stray_ref" is not connected' },
        ],
      }),
    });

    renderDetail();

    expect(await screen.findByText("iot.calibration.run.skippedTitle")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.capture.skipped")).toBeInTheDocument();
  });

  it("says nothing about skipped steps when the bench ran every one", async () => {
    renderDetail();

    expect(await screen.findByText("MiniPAR bench v1")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.run.skippedTitle")).toBeNull();
  });

  // A run left computed when the tab closed is decided here or nowhere.
  describe("deciding a run that is still computed", () => {
    it("approves it from the record", async () => {
      const approveSpy = server.mount(contract.iot.approveCalibrationRun, {
        status: 201,
        body: createDeviceCalibration({ runId: RUN_ID }),
      });
      renderManaged();

      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
      );

      await vi.waitFor(() => {
        expect(approveSpy.called).toBe(true);
      });
      expect(approveSpy.params.runId).toBe(RUN_ID);
      expect(screen.queryByText("iot.calibration.review.testRun")).toBeNull();
    });

    it("offers only Reject on a test run, and says why", async () => {
      server.mount(contract.iot.getCalibrationRun, {
        body: createCalibrationRunDetail({
          id: RUN_ID,
          deviceId: DEVICE_ID,
          definitionVersionId: null,
        }),
      });
      renderManaged();

      expect(await screen.findByText("iot.calibration.review.testRun")).toBeInTheDocument();
      expect(
        await screen.findByText("MiniPAR bench (iot.calibration.runs.testRun)"),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "iot.calibration.review.reject" })).toBeEnabled();
      expect(screen.queryByRole("button", { name: "iot.calibration.review.approve" })).toBeNull();
      expect(
        screen.queryByRole("button", { name: "iot.calibration.run.writeToDevice" }),
      ).toBeNull();
    });

    // The platform stays the guard; its refusal reads as the sentence written for its code.
    it("says why the platform refused an approval", async () => {
      server.mount(contract.iot.approveCalibrationRun, {
        status: 400,
        body: {
          defined: false,
          code: "BAD_REQUEST",
          status: 400,
          message: "A test run of a draft calibration cannot be approved",
          data: { code: "TEST_RUN_NOT_APPROVABLE", details: {} },
        },
      });
      renderManaged();

      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
      );

      await vi.waitFor(() => {
        expect(toast).toHaveBeenCalledTimes(1);
      });
      const [shown] = vi.mocked(toast).mock.calls[0];
      render(<>{shown.description}</>);
      expect(screen.getByText("errors.reason.TEST_RUN_NOT_APPROVABLE")).not.toHaveClass(
        "font-mono",
      );
    });

    it("rejects it from the record", async () => {
      const rejectSpy = server.mount(contract.iot.rejectCalibrationRun, {
        body: createCalibrationRunDetail({ id: RUN_ID, status: "rejected" }),
      });
      renderManaged();

      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.review.reject" }),
      );

      await vi.waitFor(() => {
        expect(rejectSpy.called).toBe(true);
      });
    });

    it.each([
      { mayApprove: true, mayReject: false, shown: "approve", hidden: "reject" },
      { mayApprove: false, mayReject: true, shown: "reject", hidden: "approve" },
    ])(
      "offers only $shown when only its row allows it",
      async ({ mayApprove, mayReject, shown, hidden }) => {
        render(
          <CalibrationRunDetail
            runId={RUN_ID}
            deviceId={DEVICE_ID}
            mayApprove={mayApprove}
            mayReject={mayReject}
            onBack={vi.fn()}
          />,
        );

        expect(
          await screen.findByRole("button", { name: `iot.calibration.review.${shown}` }),
        ).toBeInTheDocument();
        expect(
          screen.queryByRole("button", { name: `iot.calibration.review.${hidden}` }),
        ).toBeNull();
      },
    );

    it("offers no decision without device manage rights", async () => {
      renderDetail();

      expect(await screen.findByText("MiniPAR bench v1")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "iot.calibration.review.approve" })).toBeNull();
      expect(screen.queryByRole("button", { name: "iot.calibration.review.reject" })).toBeNull();
    });

    it("offers no decision once the run has been decided", async () => {
      server.mount(contract.iot.getCalibrationRun, {
        body: createCalibrationRunDetail({ id: RUN_ID, deviceId: DEVICE_ID, status: "approved" }),
      });
      renderManaged();

      expect(await screen.findByText("MiniPAR bench v1")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "iot.calibration.review.approve" })).toBeNull();
    });
  });

  // Approval and the write are separate events, and the write had no later path at all:
  // a session whose coefficients never reached the device was finished for good.
  describe("finishing a write that never happened", () => {
    const APPROVED = createCalibrationRunDetail({
      id: RUN_ID,
      deviceId: DEVICE_ID,
      status: "approved",
    });

    it("carries the approved calibration and its procedure to the write", async () => {
      const applied = createDeviceCalibration({ runId: RUN_ID, writtenToDeviceAt: null });
      server.mount(contract.iot.getCalibrationRun, { body: APPROVED });
      server.mount(contract.iot.listDeviceCalibrations, { body: [applied] });
      const onWriteToDevice = renderManaged();

      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.run.writeToDevice" }),
      );

      expect(onWriteToDevice).toHaveBeenCalledWith({
        calibration: applied,
        definitionId: APPROVED.definitionId,
      });
    });

    it("hands over only the blocks no later approval replaced", async () => {
      const block = { coefficients: { slope: 0.96, intercept: -1.08 } };
      const applied = createDeviceCalibration({
        runId: RUN_ID,
        blocks: { par: block, led: block },
        blockSupersededAt: { par: null, led: "2026-09-05T10:05:00.000Z" },
        writtenToDeviceAt: null,
      });
      server.mount(contract.iot.getCalibrationRun, { body: APPROVED });
      server.mount(contract.iot.listDeviceCalibrations, { body: [applied] });
      const onWriteToDevice = renderManaged();

      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.run.writeToDevice" }),
      );

      expect(onWriteToDevice).toHaveBeenCalledWith({
        calibration: { ...applied, blocks: { par: block } },
        definitionId: APPROVED.definitionId,
      });
    });

    it("offers nothing to write once a later approval replaced every block", async () => {
      server.mount(contract.iot.getCalibrationRun, { body: APPROVED });
      server.mount(contract.iot.listDeviceCalibrations, {
        body: [
          createDeviceCalibration({
            runId: RUN_ID,
            supersededAt: "2026-09-05T10:05:00.000Z",
            blockSupersededAt: { par: "2026-09-05T10:05:00.000Z" },
            writtenToDeviceAt: null,
          }),
        ],
      });
      renderManaged();

      expect(await screen.findByText("iot.calibration.run.writeNever")).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "iot.calibration.run.writeToDevice" }),
      ).toBeNull();
    });

    it("offers no write without device manage rights", async () => {
      server.mount(contract.iot.getCalibrationRun, { body: APPROVED });
      server.mount(contract.iot.listDeviceCalibrations, {
        body: [createDeviceCalibration({ runId: RUN_ID, writtenToDeviceAt: null })],
      });
      renderDetail();

      expect(await screen.findByText("iot.calibration.run.writeNever")).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "iot.calibration.run.writeToDevice" }),
      ).toBeNull();
    });

    // The write is checked against the procedure, so a manager who cannot open it is not
    // sent into a write that would leave the check out.
    it("offers nothing to write while the procedure cannot be read", async () => {
      server.mount(contract.iot.getCalibrationRun, { body: APPROVED });
      server.mount(contract.iot.listDeviceCalibrations, {
        body: [createDeviceCalibration({ runId: RUN_ID, writtenToDeviceAt: null })],
      });
      const definitionRead = server.mount(contract.iot.getCalibrationDefinition, {
        status: 403,
        body: { message: "Forbidden" },
      });
      renderManaged();

      expect(await screen.findByText("iot.calibration.run.writeNever")).toBeInTheDocument();
      await waitFor(() => {
        expect(definitionRead.called).toBe(true);
      });
      expect(
        screen.queryByRole("button", { name: "iot.calibration.run.writeToDevice" }),
      ).toBeNull();
    });

    it("offers nothing to write once the coefficients are on the device", async () => {
      server.mount(contract.iot.getCalibrationRun, { body: APPROVED });
      server.mount(contract.iot.listDeviceCalibrations, {
        body: [
          createDeviceCalibration({
            runId: RUN_ID,
            writtenToDeviceAt: "2026-09-01T10:06:00.000Z",
            writeResults: { par: { verified: true } },
          }),
        ],
      });
      renderManaged();

      expect(await screen.findByText("iot.calibration.write.verified")).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "iot.calibration.run.writeToDevice" }),
      ).toBeNull();
    });
  });
});
