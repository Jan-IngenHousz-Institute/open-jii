import { orpc } from "@/lib/orpc";
import {
  createCalibrationDefinition,
  createCalibrationRunDetail,
  createDeviceCalibration,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { createTestQueryClient, render, screen, waitFor } from "@/test/test-utils";
import type { QueryClient } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
const DEVICE = { deviceName: "MiniPAR Sensor 01", serialNumber: "MP-0001" };

const VERIFIED_REPORT = {
  id: "66666666-6666-4666-8666-666666666666",
  reportedAt: "2026-09-01T10:06:00.000Z",
  reportedBy: null,
  reportedByName: null,
  reportedSerial: null,
  results: { par: { verified: true } },
  exchanges: null,
};

function renderDetail(onBack = vi.fn()) {
  render(
    <CalibrationRunDetail
      runId={RUN_ID}
      deviceId={DEVICE_ID}
      {...DEVICE}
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
      {...DEVICE}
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

  describe("who ran it and how it was reviewed", () => {
    const REVIEWED_BY = /^iot\.calibration\.run\.reviewedBy:/;
    const REVIEWED = {
      reviewedBy: "77777777-7777-4777-8777-777777777777",
      reviewedAt: "2026-09-01T10:05:00.000Z",
      reviewedByName: "Lin Reviewer",
    };

    function mountRun(overrides: Parameters<typeof createCalibrationRunDetail>[0]) {
      server.mount(contract.iot.getCalibrationRun, {
        body: createCalibrationRunDetail({ id: RUN_ID, deviceId: DEVICE_ID, ...overrides }),
      });
    }

    it("names who ran the session and who approved it, and when", async () => {
      mountRun({ status: "approved", requestedByName: "Ada Bench", ...REVIEWED });

      renderDetail();

      expect(await screen.findByText("Ada Bench")).toBeInTheDocument();
      expect(screen.getByText("iot.calibration.run.requestedBy")).toBeInTheDocument();
      expect(screen.getByText("iot.calibration.run.approved")).toBeInTheDocument();
      const review = screen.getByText(REVIEWED_BY);
      expect(review).toHaveTextContent(/:Lin Reviewer$/);
      expect(review).toHaveTextContent(new Date(REVIEWED.reviewedAt).toLocaleString("en-US"));
      expect(screen.queryByText("iot.calibration.run.rejected")).toBeNull();
    });

    it("names who rejected it", async () => {
      mountRun({ status: "rejected", ...REVIEWED });

      renderDetail();

      expect(await screen.findByText("iot.calibration.run.rejected")).toBeInTheDocument();
      expect(screen.getByText(REVIEWED_BY)).toHaveTextContent(/:Lin Reviewer$/);
      expect(screen.queryByText("iot.calibration.run.approved")).toBeNull();
    });

    it("shows no review on a run still waiting for one", async () => {
      mountRun({ status: "computed" });

      renderDetail();

      expect(await screen.findByText("Bench Operator")).toBeInTheDocument();
      expect(screen.queryByText("iot.calibration.run.approved")).toBeNull();
      expect(screen.queryByText("iot.calibration.run.rejected")).toBeNull();
      expect(screen.queryByText(REVIEWED_BY)).toBeNull();
    });

    // The names come with the run, so a reader who may not read profiles still sees the record.
    it("falls back to an unnamed account for a person without a name, never an id", async () => {
      const profile = server.mount(contract.users.getUserProfile, { status: 403 });
      mountRun({ status: "approved", ...REVIEWED, requestedByName: null, reviewedByName: null });

      renderDetail();

      expect(await screen.findByText("common.unnamedAccount")).toBeInTheDocument();
      expect(screen.getByText(REVIEWED_BY)).toHaveTextContent(/:common\.unnamedAccount$/);
      expect(screen.queryByText(REVIEWED.reviewedBy, { exact: false })).toBeNull();
      expect(profile.called).toBe(false);
    });
  });

  it("marks a test run where a released run shows its version", async () => {
    server.mount(contract.iot.getCalibrationRun, {
      body: createCalibrationRunDetail({
        id: RUN_ID,
        deviceId: DEVICE_ID,
        definitionVersion: null,
        definitionVersionId: null,
      }),
    });

    renderDetail();

    expect(await screen.findByText("MiniPAR bench")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.runs.testRun")).toBeInTheDocument();
    expect(screen.queryByText(/MiniPAR bench v/)).toBeNull();
  });

  it("names version 2 on a run of the second release", async () => {
    server.mount(contract.iot.getCalibrationRun, {
      body: createCalibrationRunDetail({ id: RUN_ID, deviceId: DEVICE_ID, definitionVersion: 2 }),
    });

    renderDetail();

    expect(await screen.findByText("MiniPAR bench v2")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.runs.testRun")).toBeNull();
  });

  it("shows no Test run badge on a run of a released calibration", async () => {
    renderDetail();

    expect(await screen.findByText("MiniPAR bench v1")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.runs.testRun")).toBeNull();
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

  it("shows the write outcome and the check that followed it", async () => {
    server.mount(contract.iot.listDeviceCalibrations, {
      body: [
        createDeviceCalibration({
          runId: RUN_ID,
          writtenToDeviceAt: "2026-09-01T10:06:00.000Z",
          writeResults: { par: { verified: true } },
          writes: [VERIFIED_REPORT],
          blockWrittenAt: { par: "2026-09-01T10:06:00.000Z" },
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

  describe("an Ambit's stored configuration", () => {
    const BEFORE = {
      family: "ambit",
      mac: "f5e4d3c2b1a0",
      firmwareVersion: "1.1.4",
      firmwareDate: "Mar  5 2026",
      name: "Ambit 01",
      coefficients: { spec: 1, act: 1 },
      mlxCoefficients: [100, 101],
      actinicCurve: { "50": 983, "100": 2032 },
      baseline: [0, 0, 0, 0, 0, 0],
      spectralCalibration: { reported: false },
      isComplete: true,
    };
    const AFTER = {
      ...BEFORE,
      coefficients: { spec: 1.1893, act: 0.2412 },
      baseline: [1021, 987, 1103, 954, 1200, 1015],
    };

    it("lists what the unit held before the session and after the write", async () => {
      server.mount(contract.iot.getCalibrationRun, {
        body: createCalibrationRunDetail({
          id: RUN_ID,
          deviceId: DEVICE_ID,
          preInfo: BEFORE,
          postInfo: AFTER,
        }),
      });

      renderDetail();

      expect(await screen.findByText("iot.calibration.run.infoBefore")).toBeInTheDocument();
      expect(screen.getByText("iot.calibration.run.infoAfter")).toBeInTheDocument();
      expect(screen.getAllByText("iot.calibration.run.ambitMac")).toHaveLength(2);
      expect(screen.getAllByText("f5e4d3c2b1a0")).toHaveLength(2);
      expect(screen.getAllByText("Ambit 01")).toHaveLength(2);
      expect(screen.getAllByText("iot.calibration.run.ambitFirmwareBuilt")).toHaveLength(2);
      expect(screen.getByText("spec 1")).toBeInTheDocument();
      expect(screen.getByText("spec 1.1893")).toBeInTheDocument();
      expect(screen.getAllByText("50: 983")).toHaveLength(2);
      expect(screen.getByText("1021, 987, 1103, 954, 1200, 1015")).toBeInTheDocument();
      expect(screen.getAllByText("iot.calibration.run.ambitSpectralNotReported")).toHaveLength(2);
      expect(screen.queryByText("iot.calibration.run.ambitIncomplete")).toBeNull();
    });

    it("lists the spectral calibration where the firmware reported one", async () => {
      server.mount(contract.iot.getCalibrationRun, {
        body: createCalibrationRunDetail({
          id: RUN_ID,
          deviceId: DEVICE_ID,
          preInfo: {
            ...BEFORE,
            spectralCalibration: {
              reported: true,
              values: { spec_offset: [0, 0.5], par_slope: 1.05 },
            },
          },
        }),
      });

      renderDetail();

      expect(await screen.findByText("spec_offset 0, 0.5")).toBeInTheDocument();
      expect(screen.getByText("par_slope 1.05")).toBeInTheDocument();
    });

    // A dump read on a timeout keeps what it printed; the record says the rest is missing.
    it("marks a snapshot the unit cut short as incomplete", async () => {
      server.mount(contract.iot.getCalibrationRun, {
        body: createCalibrationRunDetail({
          id: RUN_ID,
          deviceId: DEVICE_ID,
          preInfo: {
            family: "ambit",
            name: "Ambit 01",
            coefficients: { spec: 1 },
            isComplete: false,
          },
        }),
      });

      renderDetail();

      expect(await screen.findByText("iot.calibration.run.ambitIncomplete")).toBeInTheDocument();
      expect(screen.getByText("Ambit 01")).toBeInTheDocument();
      expect(screen.getByText("spec 1")).toBeInTheDocument();
      // MAC, firmware, MLX, actinic curve and baseline.
      expect(screen.getAllByText("iot.calibration.run.ambitNotPrinted")).toHaveLength(5);
      expect(screen.getByText("iot.calibration.run.ambitSpectralUnread")).toBeInTheDocument();
    });
  });

  it("lists a MiniPAR's device state as the device reported it", async () => {
    server.mount(contract.iot.getCalibrationRun, {
      body: createCalibrationRunDetail({
        id: RUN_ID,
        deviceId: DEVICE_ID,
        preInfo: { helloReply: "MiniPAR,1.1,1.03", deviceName: "miniPAR" },
        postInfo: { helloReply: "MiniPAR,1.1,1.03", deviceName: "Bench-7" },
      }),
    });

    renderDetail();

    expect(await screen.findByText("iot.calibration.run.infoBefore")).toBeInTheDocument();
    expect(screen.getAllByText("helloReply")).toHaveLength(2);
    expect(screen.getAllByText("MiniPAR,1.1,1.03")).toHaveLength(2);
    expect(screen.getByText("miniPAR")).toBeInTheDocument();
    expect(screen.getByText("Bench-7")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.run.ambitMac")).toBeNull();
    expect(screen.queryByText("iot.calibration.run.ambitIncomplete")).toBeNull();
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

  it("lists the bench instruments the run recorded", async () => {
    server.mount(contract.iot.getCalibrationRun, {
      body: createCalibrationRunDetail({
        id: RUN_ID,
        deviceId: DEVICE_ID,
        instruments: [
          {
            role: "lamp",
            connected: true,
            model: "kiprim-dc",
            identityLine: "KIPRIM,DC310S,25011669,FV:V5.2.0",
            acceptedByOperator: false,
          },
        ],
      }),
    });

    renderDetail();

    expect(await screen.findByText("iot.calibration.run.benchInstruments")).toBeInTheDocument();
    expect(screen.getByText("KIPRIM,DC310S,25011669,FV:V5.2.0")).toBeInTheDocument();
  });

  it.each([
    ["recorded before runs kept them", null],
    ["with no bench instruments", []],
  ])("shows no bench instruments for a run %s", async (_label, instruments) => {
    server.mount(contract.iot.getCalibrationRun, {
      body: createCalibrationRunDetail({ id: RUN_ID, deviceId: DEVICE_ID, instruments }),
    });

    renderDetail();

    expect(await screen.findByText("MiniPAR bench v1")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.run.benchInstruments")).toBeNull();
  });

  it("shows the unit's name before and after a run that wrote it", async () => {
    server.mount(contract.iot.getCalibrationRun, {
      body: createCalibrationRunDetail({
        id: RUN_ID,
        deviceId: DEVICE_ID,
        unitName: { before: "Bench-7", after: "Greenhouse PAR 7" },
      }),
    });

    renderDetail();

    expect(await screen.findByText("iot.calibration.run.unitName")).toBeInTheDocument();
    expect(screen.getByText("Greenhouse PAR 7")).toBeInTheDocument();
  });

  it("shows no unit name for a run that wrote none", async () => {
    renderDetail();

    expect(await screen.findByText("MiniPAR bench v1")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.run.unitName")).toBeNull();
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
      expect(screen.getByText("iot.calibration.runs.testRun")).toBeInTheDocument();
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

    it("names each failed check when the output schema refuses the approval", async () => {
      server.mount(contract.iot.approveCalibrationRun, {
        status: 400,
        body: {
          defined: false,
          code: "BAD_REQUEST",
          status: 400,
          message: "Run blocks fail the output schema",
          data: {
            code: "OUTPUT_SCHEMA_FAILED",
            details: {
              checks: [
                {
                  code: "COEFFICIENT_ABOVE_MAX",
                  values: { coefficient: "par.slope", value: 24.5, max: 10 },
                },
              ],
            },
          },
        },
      });
      renderManaged();

      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
      );

      await vi.waitFor(() => {
        expect(vi.mocked(toast)).toHaveBeenCalledWith({
          title: "errors.reason.OUTPUT_SCHEMA_FAILED",
          description: "errors.reason.COEFFICIENT_ABOVE_MAX:par.slope:24.5:10",
          variant: "destructive",
        });
      });
    });

    it("says only that approval failed for any other refusal", async () => {
      server.mount(contract.iot.approveCalibrationRun, { status: 500 });
      renderManaged();

      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
      );

      await vi.waitFor(() => {
        expect(vi.mocked(toast)).toHaveBeenCalledWith(
          expect.objectContaining({ title: "iot.calibration.review.approveFailed" }),
        );
      });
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
            {...DEVICE}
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
      definitionVersion: 2,
    });

    it("carries the approved calibration and the version that took it to the write", async () => {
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
        definitionVersion: 2,
      });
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
            writes: [VERIFIED_REPORT],
            blockWrittenAt: { par: "2026-09-01T10:06:00.000Z" },
          }),
        ],
      });
      renderManaged();

      expect(await screen.findByText("iot.calibration.write.verified")).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "iot.calibration.run.writeToDevice" }),
      ).toBeNull();
    });

    // The device runs on the approval that replaced this one.
    it("offers nothing to write once a later approval superseded the calibration", async () => {
      server.mount(contract.iot.getCalibrationRun, { body: APPROVED });
      server.mount(contract.iot.listDeviceCalibrations, {
        body: [
          createDeviceCalibration({
            runId: RUN_ID,
            writtenToDeviceAt: null,
            supersededAt: "2026-09-02T08:00:00.000Z",
          }),
        ],
      });
      renderManaged();

      expect(await screen.findByText("iot.calibration.run.superseded")).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "iot.calibration.run.writeToDevice" }),
      ).toBeNull();
    });

    it("offers the write while a block no later approval replaced is unwritten", async () => {
      server.mount(contract.iot.getCalibrationRun, { body: APPROVED });
      server.mount(contract.iot.listDeviceCalibrations, {
        body: [
          createDeviceCalibration({
            runId: RUN_ID,
            blocks: { par: { coefficients: { slope: 0.96 } }, led: { coefficients: { act: 1 } } },
            blockSupersededAt: { par: "2026-09-02T08:00:00.000Z", led: null },
            blockWrittenAt: { par: null, led: null },
          }),
        ],
      });
      renderManaged();

      expect(
        await screen.findByRole("button", { name: "iot.calibration.run.writeToDevice" }),
      ).toBeInTheDocument();
      expect(screen.getByText("iot.calibration.run.blockReplaced")).toBeInTheDocument();
      expect(screen.queryByText("iot.calibration.run.superseded")).toBeNull();
    });

    // A calibration counts as written only once every block it applied is confirmed.
    it("still offers the write after a report in which a block failed", async () => {
      server.mount(contract.iot.getCalibrationRun, { body: APPROVED });
      server.mount(contract.iot.listDeviceCalibrations, {
        body: [
          createDeviceCalibration({
            runId: RUN_ID,
            writtenToDeviceAt: null,
            writeResults: { par: { verified: false, error: "timeout" } },
            writes: [
              { ...VERIFIED_REPORT, results: { par: { verified: false, error: "timeout" } } },
            ],
            blockWrittenAt: { par: null },
          }),
        ],
      });
      renderManaged();

      expect(await screen.findByText("iot.calibration.write.failed")).toBeInTheDocument();
      expect(
        await screen.findByRole("button", { name: "iot.calibration.run.writeToDevice" }),
      ).toBeInTheDocument();
    });
  });

  // The file is built from the reads the record already made, so whoever can open the run can
  // take it away, and nobody else.
  describe("exporting the run", () => {
    const EXPORT = { name: "iot.calibration.run.export" };
    const DEFINITION_ID = "33333333-3333-4333-8333-333333333333";
    const downloads: { filename: string; blob: Blob }[] = [];

    beforeEach(() => {
      server.mount(contract.iot.getCalibrationRun, {
        body: createCalibrationRunDetail({
          id: RUN_ID,
          deviceId: DEVICE_ID,
          definitionId: DEFINITION_ID,
        }),
      });
      downloads.length = 0;
      let lastBlob = new Blob();
      vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
        if (blob instanceof Blob) {
          lastBlob = blob;
        }
        return "blob:mock";
      });
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
        this: HTMLAnchorElement,
      ) {
        downloads.push({ filename: this.download, blob: lastBlob });
      });
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    function renderTracked(): QueryClient {
      const queryClient = createTestQueryClient();
      render(
        <CalibrationRunDetail
          runId={RUN_ID}
          deviceId={DEVICE_ID}
          {...DEVICE}
          mayApprove={false}
          mayReject={false}
          onBack={vi.fn()}
        />,
        { queryClient },
      );
      return queryClient;
    }

    async function waitForReads(queryClient: QueryClient, definition: "success" | "error") {
      await vi.waitFor(() => {
        expect(
          queryClient.getQueryState(
            orpc.iot.listDeviceCalibrations.queryKey({ input: { deviceId: DEVICE_ID } }),
          )?.status,
        ).toBe("success");
        expect(
          queryClient.getQueryState(
            orpc.iot.getCalibrationDefinition.queryKey({
              input: { definitionId: DEFINITION_ID },
            }),
          )?.status,
        ).toBe(definition);
      });
    }

    // jsdom's Blob has no text().
    function readText(blob: Blob): Promise<string> {
      return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
        reader.readAsText(blob);
      });
    }

    it("downloads the run it shows as one JSON file, without manage rights", async () => {
      renderDetail();

      const button = await screen.findByRole("button", EXPORT);
      await vi.waitFor(() => {
        expect(button).toBeEnabled();
      });
      await userEvent.click(button);

      expect(downloads.map(({ filename }) => filename)).toEqual([
        "minipar-sensor-01-minipar-bench-2026-09-01.json",
      ]);
      const file: unknown = JSON.parse(await readText(downloads[0]?.blob ?? new Blob()));
      expect(file).toMatchObject({
        format: "openjii.calibration-run/1",
        run: { id: RUN_ID },
        device: { id: DEVICE_ID, name: "MiniPAR Sensor 01", serialNumber: "MP-0001" },
        calibration: { name: "MiniPAR bench", version: 1 },
        ranBy: { name: "Bench Operator" },
      });
    });

    it("is not offered when the run cannot be read", async () => {
      server.mount(contract.iot.getCalibrationRun, { status: 403 });

      renderDetail();

      expect(await screen.findByText("iot.calibration.loadError")).toBeInTheDocument();
      expect(screen.queryByRole("button", EXPORT)).toBeNull();
    });

    // Without the device's write log the file would say nothing was ever written.
    it("waits for the device's writes before it exports", async () => {
      const calibrations = server.mount(contract.iot.listDeviceCalibrations, { status: 500 });

      renderDetail();

      expect(await screen.findByText("MiniPAR bench v1")).toBeInTheDocument();
      await vi.waitFor(() => {
        expect(calibrations.called).toBe(true);
      });
      expect(screen.getByRole("button", EXPORT)).toBeDisabled();
    });

    it("waits for the calibration's read before it exports", async () => {
      let release: (value?: unknown) => void = () => undefined;
      const unblock = new Promise((resolve) => {
        release = resolve;
      });
      server.mount(contract.iot.getCalibrationDefinition, {
        body: createCalibrationDefinition({ id: DEFINITION_ID, name: "MiniPAR bench" }),
        unblock,
      });

      const queryClient = renderTracked();

      const button = await screen.findByRole("button", EXPORT);
      await vi.waitFor(() => {
        expect(
          queryClient.getQueryState(
            orpc.iot.listDeviceCalibrations.queryKey({ input: { deviceId: DEVICE_ID } }),
          )?.status,
        ).toBe("success");
      });
      expect(button).toBeDisabled();

      release();

      await vi.waitFor(() => {
        expect(button).toBeEnabled();
      });
    });

    // A failed read says nothing about the name, so the file could only make one up.
    it("holds Export after the calibration's read fails", async () => {
      server.mount(contract.iot.getCalibrationDefinition, { status: 500 });

      const queryClient = renderTracked();

      await waitForReads(queryClient, "error");
      expect(screen.getByRole("button", EXPORT)).toBeDisabled();
    });

    it("exports with the calibration's name withheld from a reader who may not read it", async () => {
      server.mount(contract.iot.getCalibrationDefinition, { status: 403 });

      const queryClient = renderTracked();

      await waitForReads(queryClient, "error");
      const button = screen.getByRole("button", EXPORT);
      expect(button).toBeEnabled();
      await userEvent.click(button);

      expect(downloads.map(({ filename }) => filename)).toEqual([
        `minipar-sensor-01-${DEFINITION_ID}-2026-09-01.json`,
      ]);
      const file: unknown = JSON.parse(await readText(downloads[0]?.blob ?? new Blob()));
      // The name is withheld, so it is not among what the platform did not record.
      expect(file).toMatchObject({
        calibration: { id: DEFINITION_ID, name: null },
        withheld: ["calibration.name"],
        notRecorded: [
          "run.error",
          "review",
          "settings",
          "instruments",
          "skippedSeries",
          "blocks.computed.par.fit",
          "deviceState.before",
          "deviceState.after",
          "write",
        ],
      });
    });
  });
});
