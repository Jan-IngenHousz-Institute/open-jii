import { referencePort, supplyPort } from "@/hooks/iot/useCalibrationRig/bench-ports";
import { useIotConnections } from "@/hooks/iot/useIotConnections/useIotConnections";
import {
  createCalibrationDefinition,
  createCalibrationDefinitionDetail,
  createCalibrationDefinitionSummary,
  createCalibrationDefinitionVersion,
  createCalibrationRun,
  createDeviceCalibration,
  createIotDevice,
} from "@/test/factories";
import { API_URL } from "@/test/msw/mount";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { act, createTestQueryClient, render, screen, waitFor, within } from "@/test/test-utils";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type {
  CalibrationDefinition,
  CalibrationDefinitionDetail,
  CalibrationDefinitionVersion,
  DeviceCalibration,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { ITransportAdapter } from "@repo/iot";
import { KIPRIM_COMMANDS, KiprimDcSource, MiniParDriver, MicroPythonParReference } from "@repo/iot";
import { toast } from "@repo/ui/hooks/use-toast";

import { CalibrationWizard } from "./calibration-wizard";

vi.mock("@/hooks/iot/useIotConnections/useIotConnections", () => ({
  useIotConnections: vi.fn(),
}));

const mockOpenSerialPort = vi.fn<() => Promise<ITransportAdapter>>();

vi.mock("@/hooks/iot/useIotCommunication/useIotCommunication", () => ({
  openSerialPort: () => mockOpenSerialPort(),
}));

// Plotly has no business in jsdom; the chart's own tests cover what it is given. Mocked at
// the wrapper, because that is where the dynamic import happens, and so that a chart added
// to the capture or the review later costs this suite nothing.
vi.mock("@/components/charts/scatter-chart", () => ({
  ScatterChart: () => <div data-testid="scatter" />,
}));

vi.mock("@/components/iot-devices/calibration/result/calibration-block-chart", () => ({
  CalibrationBlockChart: () => <div data-testid="block-chart" />,
}));

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const DEFINITION_ID = "22222222-2222-4222-8222-222222222222";
const SERIAL = "A4:CF:12:AA:93:B0";

/**
 * A MiniPAR console: `par_raw` answers a reading, calibration writers echo
 * the value and the readback reports what they stored. Every line the wizard
 * sends is kept so the test can assert the exact console traffic a bench
 * session produces.
 */
function miniparConsole(readings: number[], calibratedPar = 398.1) {
  const sent: string[] = [];
  const queue = [...readings];
  const stored = { slope: 1, intercept: 0 };
  let deliver: ((data: string) => void) | undefined;

  function reply(line: string): string {
    const [command, value] = line.split(",");
    switch (command) {
      case "par_raw":
        return `\n${(queue.shift() ?? 0).toFixed(2)}\n`;
      case "par":
        return `\n${calibratedPar.toFixed(2)}\n`;
      case "cal_par_slope":
        stored.slope = Number(value);
        return `\n${value}\n`;
      case "cal_par_intercept":
        stored.intercept = Number(value);
        return `\n${value}\n`;
      case "get_cal_par":
        return `\nslope=${stored.slope.toFixed(6)},intercept=${stored.intercept.toFixed(6)}\n`;
      case "hello":
        return "\nMiniPAR,1.03\n";
      case "get_name":
        return "\nBench-7\n";
      default:
        return "error:unknown_command\n";
    }
  }

  const transport: ITransportAdapter = {
    isConnected: () => true,
    send: (payload) => {
      const line = payload.trim();
      sent.push(line);
      const answer = reply(line);
      setTimeout(() => deliver?.(answer), 0);
      return Promise.resolve();
    },
    onDataReceived: (callback) => {
      deliver = callback;
    },
    onStatusChanged: () => undefined,
    disconnect: () => Promise.resolve(),
  };

  return { transport, sent };
}

const DEFINITION = createCalibrationDefinition({ id: DEFINITION_ID, family: "minipar" });

/** The same bench, checked once after the write: calibrated PAR beside the reference. */
const DEFINITION_WITH_CHECK = createCalibrationDefinition({
  id: DEFINITION_ID,
  family: "minipar",
  captureProcedure: {
    ...DEFINITION.captureProcedure,
    verify: [
      {
        kind: "read",
        series: "par_check",
        prompt: "Keep both sensors in the same light for the check reading.",
        read: [
          { instrument: "dut", command: "par", as: "par" },
          { operator: "Enter the reference meter reading", as: "par_ref", type: "number" },
        ],
      },
    ],
  },
});

const SWEEP_CURRENTS = [0.8, 2.4, 0];

/** The same bench with the lamp and the reference on their own ports: no reading is typed in. */
const AUTOMATED_DEFINITION = createCalibrationDefinition({
  id: DEFINITION_ID,
  family: "minipar",
  captureProcedure: {
    instruments: [
      { role: "dut" },
      { role: "lamp", handshake: new KiprimDcSource().identityToken },
      { role: "par_ref", handshake: new MicroPythonParReference().identityToken },
    ],
    steps: [
      {
        kind: "sweep",
        series: "par_sweep",
        stimulus: { instrument: "lamp", set: "current_a", values: SWEEP_CURRENTS },
        read: [
          { instrument: "dut", command: "par_raw", as: "par_raw" },
          { instrument: "par_ref", command: "par", as: "par_ref" },
        ],
      },
    ],
  },
});

/** One reading under a lamp the procedure drives, and the same steps on another supply. */
const lamp = { role: "lamp", handshake: new KiprimDcSource().identityToken };
const LAMP_PROCEDURE: CalibrationDefinition["captureProcedure"] = {
  instruments: [{ role: "dut" }, lamp],
  steps: [
    {
      kind: "sweep",
      series: "par_sweep",
      stimulus: { instrument: "lamp", set: "current_a", values: [0.8] },
      read: [
        { instrument: "dut", command: "par_raw", as: "par_raw" },
        { operator: "Enter the reference meter reading", as: "par_ref", type: "number" },
      ],
    },
  ],
};
const OTHER_RIG: CalibrationDefinition["captureProcedure"] = {
  ...LAMP_PROCEDURE,
  instruments: [{ role: "dut" }, { ...lamp, model: "another supply" }],
};

/** A definition's procedure released as the given version, as the version route answers. */
function releasedAs(definition: CalibrationDefinition, version = 1): CalibrationDefinitionVersion {
  return createCalibrationDefinitionVersion({
    definitionId: definition.id,
    version,
    captureProcedure: definition.captureProcedure,
    script: definition.script,
    outputSchema: definition.outputSchema,
  });
}

/** Calibrate on a device runs the released version; only the draft's own page reads the definition. */
function mountProcedure(definition: CalibrationDefinition) {
  server.mount(contract.iot.getCalibrationDefinition, { body: definition });
  return server.mount(contract.iot.getCalibrationVersionForFirmware, {
    body: releasedAs(definition),
  });
}

type Connections = ReturnType<typeof useIotConnections>;

function mountConnections(overrides: Partial<Connections> = {}): Connections {
  const connections: Connections = {
    connections: [],
    isConnecting: false,
    error: null,
    connect: vi.fn(() => Promise.resolve()),
    disconnectDevice: vi.fn(() => Promise.resolve()),
    disconnectAll: vi.fn(() => Promise.resolve()),
    ...overrides,
  };
  vi.mocked(useIotConnections).mockReturnValue(connections);
  return connections;
}

/** MiniPAR firmware names no unit, so `deviceId` is only set where identity is the subject. */
function attachMiniPar(readings: number[], deviceId?: string, firmwareVersion?: string) {
  const console = miniparConsole(readings);
  const driver = new MiniParDriver({ timeoutMs: 500, protocolTimeoutMs: 500 });
  driver.initialize(console.transport);
  mountConnections({
    connections: [
      {
        id: "conn-1",
        label: "MiniPAR",
        family: "minipar",
        identity: { family: "minipar", deviceId, firmwareVersion, raw: {} },
        driver,
      },
    ],
  });
  return console;
}

function renderWizard(onClose = vi.fn()) {
  render(
    <CalibrationWizard
      deviceId={DEVICE_ID}
      family="minipar"
      serialNumber={SERIAL}
      onClose={onClose}
    />,
  );
  return onClose;
}

/** Choose the procedure, pass the connect step, and answer all three points. */
async function captureThreePoints() {
  await userEvent.click(await screen.findByRole("radio"));
  await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
  await screen.findByText("iot.calibration.connect.connected");
  await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
  await answerThreePoints();
}

async function answerThreePoints() {
  for (const reference of ["402.12", "142.92", "6.92"]) {
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.prompt.continue" }),
    );
    await userEvent.type(await screen.findByRole("textbox"), reference);
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.prompt.submit" }));
    // Every point the operator sets up is offered back before the sweep moves on.
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.prompt.keepReading" }),
    );
  }
}

async function pressNext() {
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
  });
  await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
}

async function pressRetry() {
  await userEvent.click(
    await screen.findByRole("button", { name: "iot.calibration.capture.retry" }),
  );
}

/** Lets a test open bench ports: the browser supports them, and each open answers as queued. */
function withSerialPorts() {
  beforeEach(() => {
    Object.defineProperty(navigator, "serial", { value: {}, configurable: true });
    mockOpenSerialPort.mockReset();
  });

  afterEach(() => {
    Reflect.deleteProperty(navigator, "serial");
  });
}

async function connectLamp() {
  const supply = supplyPort();
  mockOpenSerialPort.mockResolvedValueOnce(supply.transport);
  await userEvent.click(
    await screen.findByRole("button", { name: "iot.calibration.connect.roleAction" }),
  );
  await screen.findByText("iot.calibration.connect.roleConnected");
  return supply;
}

// Each test drives a whole procedure through the wizard, about a second locally and several times
// that while CI runs every package's suite at once.
describe("CalibrationWizard", { timeout: 20_000 }, () => {
  beforeEach(() => {
    server.mount(contract.iot.listCalibrationDefinitions, {
      body: [createCalibrationDefinitionSummary({ id: DEFINITION_ID, family: "minipar" })],
    });
    mountProcedure(DEFINITION);
    server.mount(contract.iot.getActiveDeviceCalibration, { body: null });
  });

  it("runs the manual MiniPAR procedure from choosing it to a confirmed, checked write", async () => {
    mountProcedure(DEFINITION_WITH_CHECK);
    const console = miniparConsole([420, 150, 8.33]);
    const driver = new MiniParDriver({ timeoutMs: 500, protocolTimeoutMs: 500 });
    driver.initialize(console.transport);

    vi.mocked(useIotConnections).mockReturnValue({
      connections: [
        {
          id: "conn-1",
          label: "MiniPAR",
          ordinal: 1,
          family: "minipar",
          identity: { family: "minipar", name: "MiniPAR", firmwareVersion: "1.03", raw: {} },
          driver,
        },
      ],
      isConnecting: false,
      error: null,
      connect: vi.fn(() => Promise.resolve()),
      disconnectDevice: vi.fn(() => Promise.resolve()),
      disconnectAll: vi.fn(() => Promise.resolve()),
    });

    const createSpy = server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });
    const applied = createDeviceCalibration({ deviceId: DEVICE_ID });
    server.mount(contract.iot.approveCalibrationRun, { status: 201, body: applied });
    const reportSpy = server.mount(contract.iot.reportDeviceCalibrationWrite, {
      body: { ...applied, writtenToDeviceAt: "2026-09-01T10:06:00.000Z" },
    });

    const onClose = vi.fn();
    render(
      <CalibrationWizard
        deviceId={DEVICE_ID}
        family="minipar"
        serialNumber={SERIAL}
        onClose={onClose}
      />,
    );

    // Choose the procedure.
    await userEvent.click(await screen.findByRole("radio"));
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

    // The device is already on the page; move on.
    expect(await screen.findByText("iot.calibration.connect.connected")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

    // Three light levels: acknowledge the instruction, type the reference, keep the point.
    for (const reference of ["402.12", "142.92", "6.92"]) {
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.prompt.continue" }),
      );
      await userEvent.type(await screen.findByRole("textbox"), reference);
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.prompt.submit" }));
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.prompt.keepReading" }),
      );
    }

    // Review what came back and approve it.
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
    );

    // Write it to the device.
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.write.action" }),
    );
    expect(await screen.findByText("iot.calibration.write.verified")).toBeInTheDocument();

    // The procedure's check: acknowledge the instruction, read the device, type the reference.
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.prompt.continue" }),
    );
    await userEvent.type(await screen.findByRole("textbox"), "398.5");
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.prompt.submit" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.prompt.keepReading" }),
    );
    expect(await screen.findByText("398.5")).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "iot.calibration.done.close" })).toBeEnabled();
    });
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.done.close" }));

    await waitFor(() => {
      expect(screen.getByText("iot.calibration.done.writtenHint")).toBeInTheDocument();
    });
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.done.close" }));
    expect(onClose).toHaveBeenCalled();

    // The submission carried the three captured rows and the device's version.
    expect(createSpy.params.deviceId).toBe(DEVICE_ID);
    // The write goes on record before the check, with what the device said about
    // itself afterwards; the check's readings follow in a second report.
    expect(reportSpy.callCount).toBe(2);
    expect(reportSpy.calls[0].body).toMatchObject({
      writeResults: { par: { verified: true } },
      postInfo: { helloReply: "MiniPAR,1.03", deviceName: "Bench-7" },
    });
    expect(reportSpy.calls[0].body).not.toHaveProperty("verification");
    expect(reportSpy.body).toMatchObject({
      writeResults: { par: { verified: true } },
      verification: { par_check: [{ par: 398.1, par_ref: 398.5 }] },
      postInfo: { helloReply: "MiniPAR,1.03", deviceName: "Bench-7" },
    });

    // The console saw three raw reads, both coefficient writers and their
    // readback, the identity read for the record, then the check's calibrated
    // read, in order.
    expect(console.sent).toEqual([
      "par_raw",
      "par_raw",
      "par_raw",
      "cal_par_slope,0.96",
      "cal_par_intercept,-1.08",
      "get_cal_par",
      "hello",
      "get_name",
      "par",
    ]);
  });

  it("stops with the reason when the operator declines a required step", async () => {
    const console = miniparConsole([420]);
    const driver = new MiniParDriver({ timeoutMs: 500, protocolTimeoutMs: 500 });
    driver.initialize(console.transport);
    vi.mocked(useIotConnections).mockReturnValue({
      connections: [
        {
          id: "conn-1",
          label: "MiniPAR",
          family: "minipar",
          identity: { family: "minipar", raw: {} },
          driver,
        },
      ],
      isConnecting: false,
      error: null,
      connect: vi.fn(() => Promise.resolve()),
      disconnectDevice: vi.fn(() => Promise.resolve()),
      disconnectAll: vi.fn(() => Promise.resolve()),
    });
    const createSpy = server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun(),
    });

    render(
      <CalibrationWizard
        deviceId={DEVICE_ID}
        family="minipar"
        serialNumber={SERIAL}
        onClose={vi.fn()}
      />,
    );

    await userEvent.click(await screen.findByRole("radio"));
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
    await screen.findByText("iot.calibration.connect.connected");
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.prompt.decline" }),
    );

    expect(await screen.findByText("iot.calibration.capture.aborted")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "iot.calibration.capture.retry" }),
    ).toBeInTheDocument();
    expect(createSpy.called).toBe(false);
    expect(console.sent).toEqual([]);

    // Retrying stays on the capture step, so it has to start the procedure
    // itself: the first prompt comes back and the device is read again.
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.capture.retry" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.prompt.continue" }),
    );
    await userEvent.type(await screen.findByRole("textbox"), "402.12");
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.prompt.submit" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.prompt.keepReading" }),
    );

    await waitFor(() => {
      expect(console.sent).toEqual(["par_raw"]);
    });
    expect(screen.queryByText("iot.calibration.capture.aborted")).toBeNull();
  });

  // A filter that slipped or a reference that had not settled is only correctable here,
  // and one bad reading must not cost the whole session.
  it("takes a reading again and sends the second one, keeping the first as evidence", async () => {
    const device = attachMiniPar([420, 999, 150, 8.33]);
    const createSpy = server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });
    renderWizard();

    await userEvent.click(await screen.findByRole("radio"));
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
    await screen.findByText("iot.calibration.connect.connected");
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

    // The first point is taken, rejected, and taken again at the same setpoint.
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.prompt.continue" }),
    );
    await userEvent.type(await screen.findByRole("textbox"), "402.12");
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.prompt.submit" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.prompt.retakeReading" }),
    );

    for (const reference of ["402.12", "142.92", "6.92"]) {
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.prompt.continue" }),
      );
      await userEvent.type(await screen.findByRole("textbox"), reference);
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.prompt.submit" }));
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.prompt.keepReading" }),
      );
    }

    await screen.findByRole("button", { name: "iot.calibration.review.approve" });

    expect(createSpy.body).toMatchObject({
      payload: {
        par_sweep: [
          { stimulus: "bright", par_raw: 999, par_ref: 402.12 },
          { stimulus: "medium", par_raw: 150, par_ref: 142.92 },
          { stimulus: "dim", par_raw: 8.33, par_ref: 6.92 },
        ],
        par_sweep_retaken: [{ stimulus: "bright", par_raw: 420, par_ref: 402.12 }],
      },
    });
    // The device was read four times for three points.
    expect(device.sent).toEqual(["par_raw", "par_raw", "par_raw", "par_raw"]);
  });

  it("offers to connect when no device is attached, and can go back to choosing", async () => {
    Object.defineProperty(navigator, "serial", { value: {}, configurable: true });
    const connections = mountConnections();
    renderWizard();

    await userEvent.click(await screen.findByRole("radio"));
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

    expect(await screen.findByText("iot.calibration.connect.hint")).toBeInTheDocument();
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.connect.action" }),
    );
    expect(connections.connect).toHaveBeenCalledWith("serial");
    expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.back" }));
    expect(await screen.findByText("iot.calibration.choose.hint")).toBeInTheDocument();
    Reflect.deleteProperty(navigator, "serial");
  });

  it("explains why the port cannot be opened in this browser", async () => {
    mountConnections({ error: "Port is already in use" });
    renderWizard();

    await userEvent.click(await screen.findByRole("radio"));
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

    expect(
      await screen.findByText("iot.calibration.connect.unsupportedBrowser"),
    ).toBeInTheDocument();
    expect(screen.getByText("Port is already in use")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "iot.calibration.connect.action" })).toBeDisabled();
  });

  it("rejects a run without writing anything to the device", async () => {
    const console = attachMiniPar([420, 150, 8.33]);
    server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });
    server.mount(contract.iot.rejectCalibrationRun, {
      body: createCalibrationRun({ status: "rejected" }),
    });
    const onClose = renderWizard();

    await captureThreePoints();
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.review.reject" }),
    );

    expect(await screen.findByText("iot.calibration.done.rejectedHint")).toBeInTheDocument();
    expect(console.sent).toEqual(["par_raw", "par_raw", "par_raw"]);
    // On the device's own page the run is already where it is kept.
    expect(screen.queryByText(/iot\.calibration\.done\.keptOnDevice/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.done.close" }));
    expect(onClose).toHaveBeenCalled();
  });

  describe("the review of a computed run", () => {
    it("offers Approve on a run of a released calibration", async () => {
      attachMiniPar([420, 150, 8.33]);
      server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      renderWizard();

      await captureThreePoints();

      expect(
        await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
      ).toBeEnabled();
      expect(screen.getByText("iot.calibration.review.hint")).toBeInTheDocument();
      expect(screen.queryByText("iot.calibration.review.testRun")).toBeNull();
    });

    it("offers only Reject on a test run, and says why", async () => {
      attachMiniPar([420, 150, 8.33]);
      server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({
          deviceId: DEVICE_ID,
          definitionId: DEFINITION_ID,
          definitionVersionId: null,
        }),
      });
      renderWizard();

      await captureThreePoints();

      expect(await screen.findByText("iot.calibration.review.testRun")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "iot.calibration.review.reject" })).toBeEnabled();
      expect(screen.queryByRole("button", { name: "iot.calibration.review.approve" })).toBeNull();
      expect(screen.queryByText("iot.calibration.review.hint")).toBeNull();
    });
  });

  it("stays on the review and says so when approval fails", async () => {
    attachMiniPar([420, 150, 8.33]);
    server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });
    server.mount(contract.iot.approveCalibrationRun, { status: 500 });
    renderWizard();

    await captureThreePoints();
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
    );

    await waitFor(() => {
      expect(vi.mocked(toast)).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "iot.calibration.review.approveFailed",
          variant: "destructive",
        }),
      );
    });
    expect(screen.getByRole("button", { name: "iot.calibration.review.approve" })).toBeEnabled();
  });

  // The coefficients are on the device by the time the report fails; the
  // operator must see both facts, not a blank step.
  it("keeps the write results in view when reporting them fails", async () => {
    attachMiniPar([420, 150, 8.33]);
    server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });
    server.mount(contract.iot.approveCalibrationRun, {
      status: 201,
      body: createDeviceCalibration({ deviceId: DEVICE_ID }),
    });
    server.mount(contract.iot.reportDeviceCalibrationWrite, { status: 500 });
    renderWizard();

    await captureThreePoints();
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.write.action" }),
    );

    expect(await screen.findByText("iot.calibration.write.verified")).toBeInTheDocument();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  // Approving put the calibration in force on record; the hardware can wait for another day.
  it("finishes without writing to a device it could write to", async () => {
    const console = attachMiniPar([420, 150, 8.33]);
    server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });
    server.mount(contract.iot.approveCalibrationRun, {
      status: 201,
      body: createDeviceCalibration({ deviceId: DEVICE_ID }),
    });
    renderWizard();

    await captureThreePoints();
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.write.skip" }),
    );

    expect(await screen.findByText("iot.calibration.done.notWrittenHint")).toBeInTheDocument();
    expect(console.sent.some((command) => command.startsWith("cal_par"))).toBe(false);
  });

  // A coefficient that fails to write is reported, not hidden behind "nothing written".
  it("reports a write that broke off as not confirmed, with no way to finish as unwritten", async () => {
    const console = attachMiniPar([420, 150, 8.33]);
    server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });
    const applied = createDeviceCalibration({ deviceId: DEVICE_ID });
    server.mount(contract.iot.approveCalibrationRun, { status: 201, body: applied });
    // A broken-off write is still recorded as it stands, so the session settles before the end.
    const reportSpy = server.mount(contract.iot.reportDeviceCalibrationWrite, {
      body: { ...applied, writtenToDeviceAt: "2026-09-01T10:06:00.000Z" },
    });
    renderWizard();

    await captureThreePoints();
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
    );
    const { send } = console.transport;
    console.transport.send = (payload) =>
      payload.startsWith("cal_par_intercept")
        ? Promise.reject(new Error("The device stopped answering"))
        : send(payload);
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.write.action" }),
    );

    expect(await screen.findByText("iot.calibration.write.failed")).toBeInTheDocument();
    await waitFor(() => {
      expect(reportSpy.called).toBe(true);
    });
    expect(screen.queryByRole("button", { name: "iot.calibration.write.skip" })).toBeNull();
    expect(screen.getByRole("button", { name: "iot.calibration.done.close" })).toBeInTheDocument();
  });

  // The coefficients are already on the device when the operator walks away
  // from the check; the write is recorded as it stands, without a verification.
  it("records the write without a check when the operator declines it", async () => {
    mountProcedure(DEFINITION_WITH_CHECK);
    const console = attachMiniPar([420, 150, 8.33]);
    server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });
    const applied = createDeviceCalibration({ deviceId: DEVICE_ID });
    server.mount(contract.iot.approveCalibrationRun, { status: 201, body: applied });
    const reportSpy = server.mount(contract.iot.reportDeviceCalibrationWrite, {
      body: { ...applied, writtenToDeviceAt: "2026-09-01T10:06:00.000Z" },
    });
    renderWizard();

    await captureThreePoints();
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.write.action" }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.prompt.decline" }),
    );

    expect(
      await screen.findByText("iot.calibration.write.verificationStopped"),
    ).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.write.verified")).toBeInTheDocument();
    await waitFor(() => {
      expect(reportSpy.called).toBe(true);
    });
    expect(reportSpy.callCount).toBe(1);
    expect(reportSpy.body).not.toHaveProperty("verification");
    expect(console.sent).not.toContain("par");
  });

  it("shows a load failure instead of an empty list of procedures", async () => {
    mountConnections();
    server.mount(contract.iot.listCalibrationDefinitions, { status: 500 });
    renderWizard();

    expect(await screen.findByText("iot.calibration.loadError")).toBeInTheDocument();
  });

  it("says when no procedure exists for the family", async () => {
    mountConnections();
    server.mount(contract.iot.listCalibrationDefinitions, { body: [] });
    renderWizard();

    expect(await screen.findByText("iot.calibration.choose.empty")).toBeInTheDocument();
  });

  describe("a procedure that declares bench instruments", () => {
    beforeEach(() => {
      Object.defineProperty(navigator, "serial", { value: {}, configurable: true });
      mockOpenSerialPort.mockReset();
      mountProcedure(AUTOMATED_DEFINITION);
    });

    afterEach(() => {
      Reflect.deleteProperty(navigator, "serial");
    });

    async function chooseProcedure() {
      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await screen.findByText("iot.calibration.connect.roleHeading");
    }

    function benchRow(index: number) {
      const bench = screen.getByRole("list", { name: "iot.calibration.connect.roleHeading" });
      return within(bench).getAllByRole("listitem")[index];
    }

    async function connectBenchRole(index: number) {
      await userEvent.click(
        within(benchRow(index)).getByRole("button", {
          name: "iot.calibration.connect.roleAction",
        }),
      );
    }

    it("runs a bench with a supply and a reference", async () => {
      const device = attachMiniPar([420, 150, 8.33]);
      const supply = supplyPort();
      const reference = referencePort([402.12, 142.92, 6.92]);
      mockOpenSerialPort
        .mockResolvedValueOnce(supply.transport)
        .mockResolvedValueOnce(reference.transport);
      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      renderWizard();

      await chooseProcedure();
      await connectBenchRole(0);
      await connectBenchRole(1);

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
      });
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

      await screen.findByRole("button", { name: "iot.calibration.review.approve" });

      // Every reading came off an instrument, so no operator prompt stood between the points.
      expect(createSpy.body).toMatchObject({
        payload: {
          par_sweep: [
            { stimulus: 0.8, par_raw: 420, par_ref: 402.12 },
            { stimulus: 2.4, par_raw: 150, par_ref: 142.92 },
            { stimulus: 0, par_raw: 8.33, par_ref: 6.92 },
          ],
        },
      });
      expect(device.sent).toEqual(["par_raw", "par_raw", "par_raw"]);
      await waitFor(() => {
        expect(supply.sent).toEqual([
          KIPRIM_COMMANDS.IDENTIFY,
          KIPRIM_COMMANDS.setCurrent(0.8),
          KIPRIM_COMMANDS.setCurrent(2.4),
          KIPRIM_COMMANDS.setCurrent(0),
          KIPRIM_COMMANDS.setCurrent(0),
        ]);
      });
    });

    // Walking away is the path an operator takes most often, and the one that would
    // leave a lamp driving current with no page left to turn it off.
    it("rests the bench and closes its ports when the operator leaves", async () => {
      attachMiniPar([420]);
      const supply = supplyPort();
      mockOpenSerialPort.mockResolvedValueOnce(supply.transport);
      // The close unmounts the wizard, and with it the device's connection hook, so what
      // the rig had not written by then it never writes.
      let lastWriteWhenClosed: string | undefined;
      const onClose = renderWizard(
        vi.fn(() => {
          lastWriteWhenClosed = supply.sent.at(-1);
        }),
      );

      await chooseProcedure();
      await connectBenchRole(0);
      await waitFor(() => {
        expect(
          within(benchRow(0)).getByText("iot.calibration.connect.roleConnected"),
        ).toBeInTheDocument();
      });

      // Back to the picker, then out: the ports were opened and must not stay open.
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.back" }));
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.cta.cancel" }),
      );

      await waitFor(() => {
        expect(onClose).toHaveBeenCalled();
      });
      expect(lastWriteWhenClosed).toBe(KIPRIM_COMMANDS.setCurrent(0));
      expect(supply.transport.isConnected()).toBe(false);
    });

    // Nothing connected for one version's rig may read into a run of another.
    it("drops the rig it connected when the unit's firmware switches to another version", async () => {
      attachMiniPar([420, 150, 8.33], undefined, "1.06");
      const supply = supplyPort();
      const reference = referencePort([402.12, 142.92, 6.92]);
      mockOpenSerialPort
        .mockResolvedValueOnce(supply.transport)
        .mockResolvedValueOnce(reference.transport);
      server.mount(contract.iot.getCalibrationVersionForFirmware, {
        body: (call: SpyCall) =>
          call.query.firmware === "1.05"
            ? releasedAs(DEFINITION, 1)
            : releasedAs(AUTOMATED_DEFINITION, 2),
      });
      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      // A new element each time, or React keeps the first render and never reads the new unit.
      const wizard = () => (
        <CalibrationWizard
          deviceId={DEVICE_ID}
          family="minipar"
          serialNumber={SERIAL}
          onClose={vi.fn()}
        />
      );
      const { rerender } = render(wizard());

      await chooseProcedure();
      expect(screen.getByText("iot.calibration.connect.runsVersion:2")).toBeInTheDocument();
      await connectBenchRole(0);
      await connectBenchRole(1);
      await waitFor(() => {
        expect(
          within(benchRow(1)).getByText("iot.calibration.connect.roleConnected"),
        ).toBeInTheDocument();
      });

      // Another unit on the port, on firmware only version 1 holds.
      const device = attachMiniPar([420, 150, 8.33], undefined, "1.05");
      rerender(wizard());

      expect(await screen.findByText("iot.calibration.connect.runsVersion:1")).toBeInTheDocument();
      await waitFor(() => {
        expect(supply.transport.isConnected()).toBe(false);
      });
      expect(reference.transport.isConnected()).toBe(false);
      expect(screen.queryByText("iot.calibration.connect.roleHeading")).toBeNull();

      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await answerThreePoints();
      await screen.findByRole("button", { name: "iot.calibration.review.approve" });

      expect(createSpy.body).toMatchObject({
        definitionVersion: 1,
        firmwareVersion: "1.05",
        payload: {
          par_sweep: [
            { stimulus: "bright", par_raw: 420, par_ref: 402.12 },
            { stimulus: "medium", par_raw: 150, par_ref: 142.92 },
            { stimulus: "dim", par_raw: 8.33, par_ref: 6.92 },
          ],
        },
      });
      expect(device.sent).toEqual(["par_raw", "par_raw", "par_raw"]);
    });

    it("returns the rig to rest when the run aborts", async () => {
      attachMiniPar([420, 150, 8.33]);
      const supply = supplyPort();
      // One reading short: the second point cannot be read and the sweep stops there.
      const reference = referencePort([402.12]);
      mockOpenSerialPort
        .mockResolvedValueOnce(supply.transport)
        .mockResolvedValueOnce(reference.transport);
      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun(),
      });
      renderWizard();

      await chooseProcedure();
      await connectBenchRole(0);
      await connectBenchRole(1);

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
      });
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

      expect(await screen.findByText("iot.calibration.capture.aborted")).toBeInTheDocument();
      expect(createSpy.called).toBe(false);
      expect(supply.sent).toContain(KIPRIM_COMMANDS.setCurrent(2.4));
      await waitFor(() => {
        expect(supply.sent.at(-1)).toBe(KIPRIM_COMMANDS.setCurrent(0));
      });
    });

    it("holds the run back when a bench port answers as another instrument, and says what answered", async () => {
      attachMiniPar([420]);
      mockOpenSerialPort.mockResolvedValue(referencePort([402.12]).transport);
      renderWizard();

      await chooseProcedure();
      await connectBenchRole(0);

      expect(await screen.findByText("iot.calibration.connect.roleMismatch")).toBeInTheDocument();
      expect(within(benchRow(0)).getByText(/raw REPL/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
    });
  });

  // A script that produces nothing must still leave the operator a way on.
  it("offers another pass or the exit when the script produced nothing", async () => {
    attachMiniPar([420, 150, 8.33, 420, 150, 8.33]);
    server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({
        deviceId: DEVICE_ID,
        definitionId: DEFINITION_ID,
        status: "compute_failed",
        blocks: null,
        errorMessage: "No block produced coefficients",
      }),
    });
    const onClose = renderWizard();

    await captureThreePoints();

    expect(await screen.findByText("iot.calibration.review.computeFailed")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "iot.calibration.review.approve" })).toBeNull();

    // Another pass starts the bench over without reconnecting anything.
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.capture.retry" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.prompt.decline" }),
    );
    expect(await screen.findByText("iot.calibration.capture.aborted")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.cancel" }));
    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
  });

  // Leaving the page is the only other way out of a running bench, and it leaves a lamp
  // driving current with nothing able to turn it off.
  describe("stopping a run that is under way", () => {
    it("stops on the operator's word, reads nothing further and keeps the session open", async () => {
      const device = attachMiniPar([420, 150, 8.33]);
      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun(),
      });
      renderWizard();

      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await screen.findByText("iot.calibration.connect.connected");
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

      // The first point is set up and waiting on the operator, who walks away from it.
      await screen.findByRole("button", { name: "iot.calibration.prompt.continue" });
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.capture.stop" }));

      expect(await screen.findByText("iot.calibration.capture.stopped")).toBeInTheDocument();
      expect(createSpy.called).toBe(false);
      // Stopping is not declining a step: the device was never read, and the prompt is gone.
      expect(device.sent).toEqual([]);
      expect(screen.queryByRole("button", { name: "iot.calibration.prompt.continue" })).toBeNull();
      expect(
        screen.getByRole("button", { name: "iot.calibration.capture.retry" }),
      ).toBeInTheDocument();
    });
  });

  // The bench had already been walked end to end; re-running the whole sweep to fix a
  // failed POST is the one thing an operator must never be asked to do.
  it("retries only the submission when recording a finished capture fails", async () => {
    const device = attachMiniPar([420, 150, 8.33]);
    server.mount(contract.iot.createCalibrationRun, { status: 500 });
    renderWizard();

    await captureThreePoints();

    expect(await screen.findByText("iot.calibration.capture.submitFailed")).toBeInTheDocument();
    expect(device.sent).toEqual(["par_raw", "par_raw", "par_raw"]);

    const createSpy = server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });
    await userEvent.click(
      screen.getByRole("button", { name: "iot.calibration.capture.retrySubmit" }),
    );

    await screen.findByRole("button", { name: "iot.calibration.review.approve" });
    // The same three readings, off the same three reads: the bench was not run again.
    expect(device.sent).toEqual(["par_raw", "par_raw", "par_raw"]);
    expect(createSpy.body).toMatchObject({
      payload: { par_sweep: [{ par_raw: 420 }, { par_raw: 150 }, { par_raw: 8.33 }] },
    });
  });

  // Coefficients go to whatever is on the port. Two units of a family on one bench is
  // ordinary, and approving for one while writing to the other is silent and permanent.
  describe("the unit on the port against the device on the page", () => {
    it("will not start a run on a unit registered as another device", async () => {
      attachMiniPar([420], "A4:CF:12:AA:93:B1");
      renderWizard();

      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

      expect(await screen.findByText("iot.calibration.connect.wrongUnit")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
    });

    // A MAC is printed with separators or without, in either case; the record and the
    // firmware need not agree on that to be the same unit.
    it("records the serial the unit announced when it is this device", async () => {
      attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      renderWizard();

      await captureThreePoints();
      await screen.findByRole("button", { name: "iot.calibration.review.approve" });

      expect(createSpy.body).toMatchObject({ reportedSerial: "a4cf12aa93b0" });
    });

    it("leaves the serial out for a family whose firmware names no unit", async () => {
      attachMiniPar([420, 150, 8.33]);
      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      renderWizard();

      await captureThreePoints();
      await screen.findByRole("button", { name: "iot.calibration.review.approve" });

      expect(createSpy.body).not.toHaveProperty("reportedSerial");
    });
  });

  describe("a refusal from the platform", () => {
    const serials = { deviceSerial: "A4:CF:12:AA:93:B0", reportedSerial: "a4cf12aa93b1" };
    const unitMismatchSentence = "errors.reason.UNIT_MISMATCH:A4:CF:12:AA:93:B0:a4cf12aa93b1";

    function refusal(code: string, message: string, details?: unknown) {
      return { defined: false, code: "BAD_REQUEST", status: 400, message, data: { code, details } };
    }

    // The platform stays the guard; its refusal reads as the sentence written for its code.
    it("says why the platform refused an approval", async () => {
      attachMiniPar([420, 150, 8.33]);
      server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      server.mount(contract.iot.approveCalibrationRun, {
        status: 400,
        body: refusal("TEST_RUN_NOT_APPROVABLE", "Test run", { definitionName: "MiniPAR bench" }),
      });
      renderWizard();

      await captureThreePoints();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
      );

      await vi.waitFor(() => {
        expect(toast).toHaveBeenCalledTimes(1);
      });
      const [shown] = vi.mocked(toast).mock.calls[0];
      render(<>{shown.description}</>);
      expect(
        screen.getByText("errors.reason.TEST_RUN_NOT_APPROVABLE:MiniPAR bench"),
      ).not.toHaveClass("font-mono");
    });

    it("names both serials when recording a run is refused for another unit", async () => {
      attachMiniPar([420, 150, 8.33]);
      server.mount(contract.iot.createCalibrationRun, {
        status: 400,
        body: refusal("UNIT_MISMATCH", "Wrong unit", serials),
      });
      renderWizard();

      await captureThreePoints();

      expect(await screen.findByText(unitMismatchSentence)).not.toHaveClass("font-mono");
      expect(screen.queryByText("Wrong unit")).not.toBeInTheDocument();
    });

    it("names both serials when reporting a write is refused for another unit", async () => {
      attachMiniPar([420, 150, 8.33]);
      server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      server.mount(contract.iot.approveCalibrationRun, {
        status: 201,
        body: createDeviceCalibration({ deviceId: DEVICE_ID }),
      });
      server.mount(contract.iot.reportDeviceCalibrationWrite, {
        status: 400,
        body: refusal("UNIT_MISMATCH", "Wrong unit", serials),
      });
      renderWizard();

      await captureThreePoints();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
      );
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.write.action" }),
      );

      expect(await screen.findByText(unitMismatchSentence)).toBeInTheDocument();
    });

    it("does not offer refused readings again", async () => {
      attachMiniPar([420, 150, 8.33]);
      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 400,
        body: refusal("UNIT_MISMATCH", "Wrong unit", serials),
      });
      renderWizard();

      await captureThreePoints();
      await screen.findByText(unitMismatchSentence);

      expect(
        screen.queryByRole("button", { name: "iot.calibration.capture.retrySubmit" }),
      ).toBeNull();
      expect(screen.getByRole("button", { name: "iot.calibration.done.close" })).toBeEnabled();
      expect(createSpy.callCount).toBe(1);
    });

    it("offers readings again that never reached the server", async () => {
      attachMiniPar([420, 150, 8.33]);
      server.use(
        http.post(`${API_URL}/api/v1/devices/:deviceId/calibration-runs`, () =>
          HttpResponse.error(),
        ),
      );
      renderWizard();

      await captureThreePoints();
      await screen.findByText("iot.calibration.capture.submitFailed");

      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      await userEvent.click(
        screen.getByRole("button", { name: "iot.calibration.capture.retrySubmit" }),
      );

      await screen.findByRole("button", { name: "iot.calibration.review.approve" });
      expect(createSpy.callCount).toBe(1);
    });

    it("shows another error's message as it is", async () => {
      attachMiniPar([420, 150, 8.33]);
      server.mount(contract.iot.createCalibrationRun, {
        status: 400,
        body: refusal("BAD_REQUEST", "The payload misses a series"),
      });
      renderWizard();

      await captureThreePoints();

      expect(await screen.findByText("The payload misses a series")).toHaveClass("font-mono");
    });

    it("shows the message when a unit refusal arrives without both serials", async () => {
      attachMiniPar([420, 150, 8.33]);
      server.mount(contract.iot.createCalibrationRun, {
        status: 400,
        body: refusal("UNIT_MISMATCH", "Wrong unit"),
      });
      renderWizard();

      await captureThreePoints();

      expect(await screen.findByText("Wrong unit")).toBeInTheDocument();
    });
  });

  // The coefficients are on the hardware by the time the report can fail. Writing again to
  // fix a failure that never involved the device would put them there twice.
  it("records a write again without writing to the device again", async () => {
    const device = attachMiniPar([420, 150, 8.33]);
    server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });
    const applied = createDeviceCalibration({ deviceId: DEVICE_ID });
    server.mount(contract.iot.approveCalibrationRun, { status: 201, body: applied });
    server.mount(contract.iot.reportDeviceCalibrationWrite, { status: 500 });
    renderWizard();

    await captureThreePoints();
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.write.action" }),
    );

    expect(await screen.findByText("iot.calibration.write.reportFailed")).toBeInTheDocument();
    const afterWrite = [...device.sent];

    const reportSpy = server.mount(contract.iot.reportDeviceCalibrationWrite, {
      body: { ...applied, writtenToDeviceAt: "2026-09-01T10:06:00.000Z" },
    });
    await userEvent.click(
      screen.getByRole("button", { name: "iot.calibration.write.retryReport" }),
    );

    await waitFor(() => {
      expect(reportSpy.called).toBe(true);
    });
    expect(device.sent).toEqual(afterWrite);
    expect(reportSpy.params.calibrationId).toBe(applied.id);
  });

  // A run left approved when the tab closed had no later path to the hardware at all.
  describe("a session that only writes", () => {
    const APPLIED = createDeviceCalibration({ deviceId: DEVICE_ID, writtenToDeviceAt: null });

    function mountReport() {
      return server.mount(contract.iot.reportDeviceCalibrationWrite, {
        body: { ...APPLIED, writtenToDeviceAt: "2026-09-02T09:00:00.000Z" },
      });
    }

    function renderWriteOnly(calibration: DeviceCalibration, definitionVersion: number) {
      render(
        <CalibrationWizard
          deviceId={DEVICE_ID}
          family="minipar"
          serialNumber={SERIAL}
          writeSession={{ calibration, definitionId: DEFINITION_ID, definitionVersion }}
          onClose={vi.fn()}
        />,
      );
    }

    it("connects, writes the approved calibration and records it", async () => {
      const device = attachMiniPar([]);
      server.mount(contract.iot.getCalibrationDefinitionVersion, {
        body: releasedAs(DEFINITION, 1),
      });
      const reportSpy = mountReport();
      renderWriteOnly(APPLIED, 1);

      // No procedure to choose and nothing to measure: connect, then write.
      expect(await screen.findByText("iot.calibration.connect.connected")).toBeInTheDocument();
      expect(screen.queryByRole("radio")).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

      // Writing is the whole point of this session, so finishing without it is not offered;
      // leaving is, and it claims nothing about the device.
      const writeButton = await screen.findByRole("button", {
        name: "iot.calibration.write.action",
      });
      expect(screen.queryByRole("button", { name: "iot.calibration.write.skip" })).toBeNull();
      expect(
        screen.getByRole("button", { name: "iot.calibration.cta.cancel" }),
      ).toBeInTheDocument();
      await userEvent.click(writeButton);

      expect(await screen.findByText("iot.calibration.write.verified")).toBeInTheDocument();
      await waitFor(() => {
        expect(reportSpy.called).toBe(true);
      });
      expect(reportSpy.params.calibrationId).toBe(APPLIED.id);
      expect(device.sent).toContain("get_cal_par");
    });

    it("checks the write with the version its run recorded while a later one is the latest release", async () => {
      attachMiniPar([], undefined, "1.05");
      const versionTwo = releasedAs(
        createCalibrationDefinition({
          ...DEFINITION_WITH_CHECK,
          captureProcedure: {
            ...DEFINITION_WITH_CHECK.captureProcedure,
            verify: [
              {
                kind: "read",
                series: "par_recheck",
                read: [{ instrument: "dut", command: "par", as: "par" }],
              },
            ],
          },
        }),
        2,
      );
      const routeSpy = server.mount(contract.iot.getCalibrationVersionForFirmware, {
        body: versionTwo,
      });
      const versionSpy = server.mount(contract.iot.getCalibrationDefinitionVersion, {
        body: releasedAs(DEFINITION_WITH_CHECK, 1),
      });
      const reportSpy = mountReport();
      renderWriteOnly(APPLIED, 1);

      expect(await screen.findByText("iot.calibration.connect.runsVersion:1")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.write.action" }),
      );

      // Version 1's check: the operator's reference beside the calibrated read.
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.prompt.continue" }),
      );
      await userEvent.type(await screen.findByRole("textbox"), "398.5");
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.prompt.submit" }));
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.prompt.keepReading" }),
      );

      await waitFor(() => {
        expect(reportSpy.callCount).toBe(2);
      });
      expect(reportSpy.body).toMatchObject({
        verification: { par_check: [{ par: 398.1, par_ref: 398.5 }] },
      });
      expect(versionSpy.params).toMatchObject({ definitionId: DEFINITION_ID, version: "1" });
      expect(routeSpy.called).toBe(false);
    });

    it("holds back a unit whose firmware the run's version does not apply to, and says why", async () => {
      const device = attachMiniPar([], undefined, "1.06");
      server.mount(contract.iot.getCalibrationDefinitionVersion, {
        body: {
          ...releasedAs(DEFINITION, 1),
          minFirmwareVersion: "1.03",
          maxFirmwareVersion: "1.05",
        },
      });
      renderWriteOnly(APPLIED, 1);

      expect(
        await screen.findByText(
          "iot.calibration.connect.outsideVersion:1:errors.firmwareRange.between:1.06",
        ),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
      expect(screen.queryByText("iot.calibration.connect.runsVersion:1")).toBeNull();
      expect(device.sent).toEqual([]);
    });
  });

  describe("the version a unit runs", () => {
    function refusal(code: string, status: number, details: unknown) {
      return {
        defined: false,
        code: "BAD_REQUEST",
        status,
        message: code,
        data: { code, details },
      };
    }

    function versionRoute(answer: (firmware: string | null) => Response) {
      server.use(
        http.get(`${API_URL}/api/v1/calibration-definitions/:definitionId/version`, ({ request }) =>
          answer(new URL(request.url).searchParams.get("firmware")),
        ),
      );
    }

    it("records the run against the version the route picked", async () => {
      attachMiniPar([420, 150, 8.33]);
      const versionSpy = mountProcedure(DEFINITION);
      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      renderWizard();

      await captureThreePoints();
      await screen.findByRole("button", { name: "iot.calibration.review.approve" });

      expect(versionSpy.calls[0].query).not.toHaveProperty("firmware");
      expect(createSpy.body).toMatchObject({ definitionId: DEFINITION_ID, definitionVersion: 1 });
    });

    it("shows the latest release first, then asks with the unit's firmware and runs what fits", async () => {
      attachMiniPar([420, 150, 8.33], undefined, "1.05");
      const versionSpy = server.mount(contract.iot.getCalibrationVersionForFirmware, {
        body: (call: SpyCall) =>
          call.query.firmware === "1.05" ? releasedAs(DEFINITION, 1) : releasedAs(DEFINITION, 2),
      });
      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      renderWizard();

      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      expect(await screen.findByText("iot.calibration.connect.runsVersion:1")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await answerThreePoints();
      await screen.findByRole("button", { name: "iot.calibration.review.approve" });

      expect(versionSpy.calls.map((call) => call.query.firmware)).toEqual([undefined, "1.05"]);
      expect(createSpy.body).toMatchObject({ definitionVersion: 1, firmwareVersion: "1.05" });
    });

    it("refuses a unit outside every range in words, before anything is measured", async () => {
      const device = attachMiniPar([420, 150, 8.33], undefined, "1.02");
      versionRoute((firmware) =>
        firmware === "1.02"
          ? HttpResponse.json(
              refusal("FIRMWARE_OUT_OF_RANGE", 400, {
                firmwareVersion: "1.02",
                ranges: [{ version: 1, minFirmwareVersion: "1.03", maxFirmwareVersion: "1.05" }],
              }),
              { status: 400 },
            )
          : HttpResponse.json(releasedAs(DEFINITION, 1)),
      );
      renderWizard();

      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

      expect(
        await screen.findByText(
          "errors.reason.FIRMWARE_OUT_OF_RANGE:1.02:errors.firmwareRange.between",
        ),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
      expect(device.sent).toEqual([]);
    });

    it("runs a unit that reports no firmware on the earlier version open to it", async () => {
      attachMiniPar([420, 150, 8.33]);
      const versionSpy = server.mount(contract.iot.getCalibrationVersionForFirmware, {
        body: (call: SpyCall) =>
          call.query.firmwareUnreported === "true"
            ? releasedAs(DEFINITION, 1)
            : { ...releasedAs(DEFINITION, 2), minFirmwareVersion: "1.06" },
      });
      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      renderWizard();

      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      expect(await screen.findByText("iot.calibration.connect.runsVersion:1")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await answerThreePoints();
      await screen.findByRole("button", { name: "iot.calibration.review.approve" });

      expect(versionSpy.calls.map((call) => call.query)).toEqual([
        {},
        { firmwareUnreported: "true" },
      ]);
      expect(createSpy.body).toMatchObject({ definitionVersion: 1 });
      expect(createSpy.body).not.toHaveProperty("firmwareVersion");
    });

    it("refuses a unit that reports no firmware when every version has a range", async () => {
      const device = attachMiniPar([420, 150, 8.33]);
      const ranges = [{ version: 1, minFirmwareVersion: "1.06", maxFirmwareVersion: null }];
      server.use(
        http.get(
          `${API_URL}/api/v1/calibration-definitions/:definitionId/version`,
          ({ request }) =>
            new URL(request.url).searchParams.has("firmwareUnreported")
              ? HttpResponse.json(refusal("FIRMWARE_NOT_REPORTED", 400, { ranges }), {
                  status: 400,
                })
              : HttpResponse.json({ ...releasedAs(DEFINITION, 1), minFirmwareVersion: "1.06" }),
        ),
      );
      renderWizard();

      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

      expect(
        await screen.findByText("errors.reason.FIRMWARE_NOT_REPORTED:errors.firmwareRange.from"),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
      expect(screen.queryByText(/iot\.calibration\.connect\.runsVersion/)).toBeNull();
      expect(device.sent).toEqual([]);
    });

    it("says a calibration with no release cannot calibrate a device", async () => {
      attachMiniPar([420]);
      versionRoute(() =>
        HttpResponse.json(
          refusal("CALIBRATION_NOT_RELEASED", 404, { definitionName: "MiniPAR bench" }),
          { status: 404 },
        ),
      );
      renderWizard();

      await userEvent.click(await screen.findByRole("radio"));

      expect(
        await screen.findByText("errors.reason.CALIBRATION_NOT_RELEASED:MiniPAR bench"),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
    });

    describe("when a newer version is released during the session", () => {
      withSerialPorts();

      function release(procedure: CalibrationDefinition["captureProcedure"], version: number) {
        return server.mount(contract.iot.getCalibrationVersionForFirmware, {
          body: releasedAs({ ...DEFINITION, captureProcedure: procedure }, version),
        });
      }

      function renderReleasedRun() {
        const queryClient = createTestQueryClient();
        render(
          <CalibrationWizard
            deviceId={DEVICE_ID}
            family="minipar"
            serialNumber={SERIAL}
            presetDefinitionId={DEFINITION_ID}
            onClose={vi.fn()}
          />,
          { queryClient },
        );
        return queryClient;
      }

      it("keeps the lamp and records the version it started on", async () => {
        attachMiniPar([420], undefined, "1.05");
        const createSpy = server.mount(contract.iot.createCalibrationRun, {
          status: 201,
          body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
        });
        release(LAMP_PROCEDURE, 1);
        const queryClient = renderReleasedRun();
        const supply = await connectLamp();
        await pressNext();
        const reading = await screen.findByRole("textbox");

        const versionSpy = release(OTHER_RIG, 2);
        await act(() => queryClient.invalidateQueries());
        expect(versionSpy.called).toBe(true);

        await userEvent.type(reading, "402.12");
        expect(supply.sent).toEqual([KIPRIM_COMMANDS.IDENTIFY, KIPRIM_COMMANDS.setCurrent(0.8)]);
        expect(supply.transport.isConnected()).toBe(true);

        await userEvent.click(
          screen.getByRole("button", { name: "iot.calibration.prompt.submit" }),
        );
        await screen.findByRole("button", { name: "iot.calibration.review.approve" });
        expect(createSpy.body).toMatchObject({
          definitionVersion: 1,
          payload: { par_sweep: [{ stimulus: 0.8, par_raw: 420, par_ref: 402.12 }] },
        });
      });

      it("sends the readings again under the version they were taken with", async () => {
        attachMiniPar([420, 150, 8.33], undefined, "1.05");
        server.mount(contract.iot.createCalibrationRun, { status: 503 });
        const queryClient = renderReleasedRun();
        await pressNext();
        await answerThreePoints();
        await screen.findByText("iot.calibration.capture.submitFailed");

        release(DEFINITION.captureProcedure, 2);
        await act(() => queryClient.invalidateQueries());
        const createSpy = server.mount(contract.iot.createCalibrationRun, {
          status: 201,
          body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
        });
        await userEvent.click(
          screen.getByRole("button", { name: "iot.calibration.capture.retrySubmit" }),
        );

        await screen.findByRole("button", { name: "iot.calibration.review.approve" });
        expect(createSpy.body).toMatchObject({ definitionVersion: 1 });
      });

      it("checks the write with the steps of the version it ran", async () => {
        attachMiniPar([420, 150, 8.33], undefined, "1.05");
        const applied = createDeviceCalibration({ deviceId: DEVICE_ID });
        server.mount(contract.iot.createCalibrationRun, {
          status: 201,
          body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
        });
        server.mount(contract.iot.approveCalibrationRun, { status: 201, body: applied });
        server.mount(contract.iot.reportDeviceCalibrationWrite, { body: applied });
        release(DEFINITION_WITH_CHECK.captureProcedure, 1);
        const queryClient = renderReleasedRun();
        await pressNext();
        await answerThreePoints();
        const approve = await screen.findByRole("button", {
          name: "iot.calibration.review.approve",
        });

        release(DEFINITION.captureProcedure, 2);
        await act(() => queryClient.invalidateQueries());
        await userEvent.click(approve);
        await userEvent.click(
          await screen.findByRole("button", { name: "iot.calibration.write.action" }),
        );

        expect(
          await screen.findByText("Keep both sensors in the same light for the check reading."),
        ).toBeInTheDocument();
      });

      it("goes back to Connect when a retry finds it needs another instrument", async () => {
        const device = attachMiniPar([420], undefined, "1.05");
        release(LAMP_PROCEDURE, 1);
        const queryClient = renderReleasedRun();
        const supply = await connectLamp();
        await pressNext();
        await screen.findByRole("textbox");
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.capture.stop" }));
        await screen.findByText("iot.calibration.capture.stopped");
        const sentBefore = device.sent.length;

        release(OTHER_RIG, 2);
        await act(() => queryClient.invalidateQueries());
        await pressRetry();

        expect(await screen.findByText("iot.calibration.connect.rigChanged")).toBeInTheDocument();
        expect(screen.getByText("iot.calibration.connect.runsVersion:2")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
        await waitFor(() => {
          expect(supply.transport.isConnected()).toBe(false);
        });
        expect(device.sent).toHaveLength(sentBefore);
      });
    });

    describe("a test run of the open draft, from the calibration's own page", () => {
      const DRAFT = createCalibrationDefinitionDetail({ ...DEFINITION, name: "MiniPAR bench" });

      const RELEASED = { ...DRAFT, isDraft: false, latestReleasedVersion: 1 };

      /** What the server holds from here on, whatever the page loaded before. */
      function serverHolds(definition: CalibrationDefinitionDetail) {
        return server.mount(contract.iot.getCalibrationDefinition, { body: definition });
      }

      function renderDraftRun(overrides: Partial<CalibrationDefinitionDetail> = {}) {
        const versionSpy = mountProcedure({ ...DRAFT, ...overrides });
        const onClose = vi.fn();
        const queryClient = createTestQueryClient();
        render(
          <CalibrationWizard
            deviceId={DEVICE_ID}
            family="minipar"
            serialNumber={SERIAL}
            presetDefinitionId={DEFINITION_ID}
            runsDraft
            onClose={onClose}
          />,
          { queryClient },
        );
        return { versionSpy, onClose, queryClient };
      }

      async function stopRun() {
        await screen.findByRole("button", { name: "iot.calibration.prompt.continue" });
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.capture.stop" }));
        await screen.findByText("iot.calibration.capture.stopped");
      }

      function expectOnlyClose() {
        expect(screen.queryByRole("button", { name: "iot.calibration.capture.retry" })).toBeNull();
        expect(screen.getByRole("button", { name: "iot.calibration.done.close" })).toBeEnabled();
      }

      it("records a test run, naming no version", async () => {
        attachMiniPar([420, 150, 8.33], undefined, "1.05");
        const createSpy = server.mount(contract.iot.createCalibrationRun, {
          status: 201,
          body: createCalibrationRun({ deviceId: DEVICE_ID, definitionVersionId: null }),
        });
        const { versionSpy } = renderDraftRun({ minFirmwareVersion: "1.05" });

        await screen.findByText("iot.calibration.connect.connected");
        expect(screen.queryByText(/iot\.calibration\.connect\.runsVersion/)).toBeNull();
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
        await answerThreePoints();
        await screen.findByText("iot.calibration.review.testRun");

        expect(versionSpy.called).toBe(false);
        expect(createSpy.body).not.toHaveProperty("definitionVersion");
        expect(createSpy.body).toMatchObject({
          definitionId: DEFINITION_ID,
          firmwareVersion: "1.05",
        });
      });

      it("holds back a unit outside the draft's own range, before anything is measured", async () => {
        const device = attachMiniPar([420, 150, 8.33], undefined, "1.05");
        renderDraftRun({ minFirmwareVersion: "1.06" });

        expect(
          await screen.findByText(
            "iot.calibration.connect.outsideDraft:errors.firmwareRange.from:1.05",
          ),
        ).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
        expect(device.sent).toEqual([]);
      });

      it("holds back a unit that reports no firmware from a draft with a range", async () => {
        attachMiniPar([420, 150, 8.33]);
        renderDraftRun({ maxFirmwareVersion: "1.05" });

        expect(
          await screen.findByText(
            "iot.calibration.connect.outsideDraftUnreported:errors.firmwareRange.upTo",
          ),
        ).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
      });

      it("holds back a draft released since the page opened", async () => {
        attachMiniPar([420, 150, 8.33], undefined, "1.05");
        renderDraftRun({ isDraft: false });

        expect(
          await screen.findByText("iot.calibration.connect.draftReleased"),
        ).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
      });

      it("asks before Next, and measures nothing on a draft released since the page loaded", async () => {
        const device = attachMiniPar([420, 150, 8.33], undefined, "1.05");
        renderDraftRun();
        await screen.findByText("iot.calibration.connect.connected");

        serverHolds(RELEASED);
        await pressNext();

        expect(
          await screen.findByText("iot.calibration.connect.draftReleased"),
        ).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
        expect(
          screen.queryByRole("button", { name: "iot.calibration.prompt.continue" }),
        ).toBeNull();
        expect(device.sent).toEqual([]);
      });

      it("asks before Next, and measures nothing on a unit the draft's range now leaves out", async () => {
        const device = attachMiniPar([420, 150, 8.33], undefined, "1.05");
        renderDraftRun({ minFirmwareVersion: "1.03" });
        await screen.findByText("iot.calibration.connect.connected");

        serverHolds({ ...DRAFT, minFirmwareVersion: "1.06" });
        await pressNext();

        expect(
          await screen.findByText(
            "iot.calibration.connect.outsideDraft:errors.firmwareRange.from:1.05",
          ),
        ).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
        expect(device.sent).toEqual([]);
      });

      it("asks before a stopped run is retried, and leaves only Close once the draft is released", async () => {
        const device = attachMiniPar([420, 150, 8.33], undefined, "1.05");
        renderDraftRun();
        await pressNext();
        await stopRun();

        serverHolds(RELEASED);
        await pressRetry();

        expect(
          await screen.findByText("iot.calibration.connect.draftReleased"),
        ).toBeInTheDocument();
        expectOnlyClose();
        expect(
          screen.queryByRole("button", { name: "iot.calibration.prompt.continue" }),
        ).toBeNull();
        expect(device.sent).toEqual([]);
      });

      it("asks before a run that computed nothing is retried, and leaves only Close once the draft is released", async () => {
        const device = attachMiniPar([420, 150, 8.33, 420, 150, 8.33], undefined, "1.05");
        const createSpy = server.mount(contract.iot.createCalibrationRun, {
          status: 201,
          body: createCalibrationRun({
            deviceId: DEVICE_ID,
            definitionVersionId: null,
            status: "compute_failed",
            blocks: null,
          }),
        });
        renderDraftRun();
        await pressNext();
        await answerThreePoints();
        await screen.findByText("iot.calibration.review.computeFailed");

        serverHolds(RELEASED);
        await pressRetry();

        expect(
          await screen.findByText("iot.calibration.connect.draftReleased"),
        ).toBeInTheDocument();
        expectOnlyClose();
        expect(screen.getByText("iot.calibration.review.computeFailed")).toBeInTheDocument();
        expect(device.sent).toHaveLength(3);
        expect(createSpy.callCount).toBe(1);
      });

      it("starts nothing while the server cannot be asked, says so, and tries again", async () => {
        const device = attachMiniPar([420, 150, 8.33], undefined, "1.05");
        renderDraftRun();
        await screen.findByText("iot.calibration.connect.connected");

        server.use(
          http.get(`${API_URL}/api/v1/calibration-definitions/:definitionId`, () =>
            HttpResponse.error(),
          ),
        );
        await pressNext();

        expect(
          await screen.findByText("iot.calibration.connect.draftUnchecked"),
        ).toBeInTheDocument();
        expect(
          screen.queryByRole("button", { name: "iot.calibration.prompt.continue" }),
        ).toBeNull();

        serverHolds(DRAFT);
        await pressNext();
        await stopRun();

        expect(screen.queryByText("iot.calibration.connect.draftUnchecked")).toBeNull();
        expect(device.sent).toEqual([]);
      });

      it("measures with the steps an edit left, when the bench stays the same", async () => {
        attachMiniPar([420, 150, 8.33], undefined, "1.05");
        const createSpy = server.mount(contract.iot.createCalibrationRun, {
          status: 201,
          body: createCalibrationRun({ deviceId: DEVICE_ID, definitionVersionId: null }),
        });
        renderDraftRun();
        await screen.findByText("iot.calibration.connect.connected");

        const steps = DRAFT.captureProcedure.steps.map((entry) =>
          entry.kind === "sweep" ? { ...entry, series: "par_resweep" } : entry,
        );
        serverHolds({ ...DRAFT, captureProcedure: { ...DRAFT.captureProcedure, steps } });
        await pressNext();
        await answerThreePoints();
        await screen.findByText("iot.calibration.review.testRun");

        expect(createSpy.body).toMatchObject({ payload: { par_resweep: [{}, {}, {}] } });
      });

      describe("on a bench with a lamp on a port of its own", () => {
        withSerialPorts();

        it("keeps the lamp connected through the question when the draft is unchanged", async () => {
          attachMiniPar([420], undefined, "1.05");
          renderDraftRun({ captureProcedure: LAMP_PROCEDURE });
          const supply = await connectLamp();

          const askSpy = serverHolds({ ...DRAFT, captureProcedure: LAMP_PROCEDURE });
          await pressNext();
          await screen.findByRole("textbox");

          expect(askSpy.callCount).toBe(1);
          expect(supply.transport.isConnected()).toBe(true);
          expect(supply.sent).toEqual([KIPRIM_COMMANDS.IDENTIFY, KIPRIM_COMMANDS.setCurrent(0.8)]);
        });

        it("leaves the lamp alone when an edit reaches the page while the bench measures", async () => {
          attachMiniPar([420], undefined, "1.05");
          const createSpy = server.mount(contract.iot.createCalibrationRun, {
            status: 201,
            body: createCalibrationRun({ deviceId: DEVICE_ID, definitionVersionId: null }),
          });
          const { queryClient } = renderDraftRun({ captureProcedure: LAMP_PROCEDURE });
          const supply = await connectLamp();
          await pressNext();
          const reading = await screen.findByRole("textbox");

          const refetch = serverHolds({ ...DRAFT, captureProcedure: OTHER_RIG });
          await act(() => queryClient.invalidateQueries());
          expect(refetch.called).toBe(true);

          await userEvent.type(reading, "402.12");
          expect(supply.sent).toEqual([KIPRIM_COMMANDS.IDENTIFY, KIPRIM_COMMANDS.setCurrent(0.8)]);
          expect(supply.transport.isConnected()).toBe(true);

          await userEvent.click(
            screen.getByRole("button", { name: "iot.calibration.prompt.submit" }),
          );
          await screen.findByText("iot.calibration.review.testRun");
          expect(createSpy.body).toMatchObject({
            payload: { par_sweep: [{ stimulus: 0.8, par_raw: 420, par_ref: 402.12 }] },
          });
        });

        it("goes back to Connect when a retry finds the draft needs another instrument", async () => {
          const device = attachMiniPar([420], undefined, "1.05");
          renderDraftRun({ captureProcedure: LAMP_PROCEDURE });
          const supply = await connectLamp();
          await pressNext();
          await screen.findByRole("textbox");
          await userEvent.click(
            screen.getByRole("button", { name: "iot.calibration.capture.stop" }),
          );
          await screen.findByText("iot.calibration.capture.stopped");
          const sentBefore = device.sent.length;

          serverHolds({ ...DRAFT, captureProcedure: OTHER_RIG });
          await pressRetry();

          expect(await screen.findByText("iot.calibration.connect.rigChanged")).toBeInTheDocument();
          expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
          await waitFor(() => {
            expect(supply.transport.isConnected()).toBe(false);
          });
          expect(device.sent).toHaveLength(sentBefore);
        });
      });

      it("keeps the readings but offers no retry once the draft was released under the run", async () => {
        attachMiniPar([420, 150, 8.33], undefined, "1.05");
        const createSpy = server.mount(contract.iot.createCalibrationRun, {
          status: 400,
          body: refusal("NO_OPEN_DRAFT", 400, { definitionName: "MiniPAR bench" }),
        });
        const { onClose } = renderDraftRun();

        await screen.findByText("iot.calibration.connect.connected");
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
        await answerThreePoints();

        expect(
          await screen.findByText("errors.reason.NO_OPEN_DRAFT:MiniPAR bench"),
        ).toBeInTheDocument();
        expect(screen.getByText("iot.calibration.capture.series")).toBeInTheDocument();
        expect(
          screen.queryByRole("button", { name: "iot.calibration.capture.retrySubmit" }),
        ).toBeNull();
        expect(createSpy.callCount).toBe(1);

        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.done.close" }));
        await waitFor(() => {
          expect(onClose).toHaveBeenCalledTimes(1);
        });
      });
    });
  });

  // A sitting binds the rig once and passes many units through it, so it neither asks which
  // device is coming nor decides anything between them.
  describe("a sitting, with no device named up front", () => {
    const REGISTERED = createIotDevice({
      deviceType: "minipar",
      serialNumber: "A4:CF:12:AA:93:B0",
      name: "Bench MiniPAR",
    });

    function renderSitting() {
      render(<CalibrationWizard family="minipar" onClose={vi.fn()} />);
    }

    beforeEach(() => {
      server.mount(contract.iot.listIotDevices, { body: [REGISTERED] });
      server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: REGISTERED.id, definitionId: DEFINITION_ID }),
      });
    });

    it("records the unit the port named and stops short of deciding anything", async () => {
      attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
      renderSitting();

      await captureThreePoints();

      expect(await screen.findByText("iot.calibration.sitting.recorded")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "iot.calibration.review.approve" })).toBeNull();
    });

    it("keeps the sitting's tally so a unit is not run twice", async () => {
      attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
      renderSitting();

      await captureThreePoints();
      await screen.findByText("iot.calibration.sitting.recorded");

      expect(screen.getByText("Bench MiniPAR")).toBeInTheDocument();
      expect(screen.getByText("iot.calibration.sitting.recordedOf")).toBeInTheDocument();
    });

    it("returns to the port for the next unit, resting the bench rather than closing it", async () => {
      const console = miniparConsole([420, 150, 8.33]);
      const driver = new MiniParDriver({ timeoutMs: 500, protocolTimeoutMs: 500 });
      driver.initialize(console.transport);
      const connections = mountConnections({
        connections: [
          {
            id: "conn-1",
            label: "MiniPAR",
            family: "minipar",
            identity: { family: "minipar", deviceId: "a4cf12aa93b0", raw: {} },
            driver,
          },
        ],
      });
      renderSitting();

      await captureThreePoints();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.sitting.nextUnit" }),
      );

      await waitFor(() => {
        expect(connections.disconnectAll).toHaveBeenCalled();
      });
      // The tally outlives the unit: the rig and the sitting are still standing.
      expect(await screen.findByText("iot.calibration.sitting.thisSitting")).toBeInTheDocument();
    });

    it("measures the next unit as it did the first", async () => {
      const console = attachMiniPar([420, 150, 8.33, 410, 140, 8.1], "a4cf12aa93b0");
      renderSitting();

      await captureThreePoints();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.sitting.nextUnit" }),
      );
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.cta.next" }),
      );
      await answerThreePoints();

      expect(await screen.findByText("iot.calibration.sitting.recorded")).toBeInTheDocument();
      expect(console.sent).toHaveLength(6);
    });

    describe("asks again which version the next unit runs", () => {
      async function measureAndTakeTheNext() {
        await captureThreePoints();
        await userEvent.click(
          await screen.findByRole("button", { name: "iot.calibration.sitting.nextUnit" }),
        );
        await pressNext();
        await answerThreePoints();
        await screen.findByText("iot.calibration.sitting.recorded");
      }

      /** The version of each run recorded, with the version route answering as given after the first. */
      function versionsRecorded(answer: { status: number; body?: unknown }) {
        const recorded: unknown[] = [];
        server.mount(contract.iot.createCalibrationRun, {
          status: 201,
          body: (call: SpyCall) => {
            recorded.push(call.body);
            answerVersion(answer);
            return createCalibrationRun({
              deviceId: REGISTERED.id,
              definitionId: DEFINITION_ID,
            });
          },
        });
        return recorded;
      }

      const askedAgain = vi.fn();

      function answerVersion({ status, body }: { status: number; body?: unknown }) {
        server.use(
          http.get(`${API_URL}/api/v1/calibration-definitions/:definitionId/version`, () => {
            askedAgain();
            return HttpResponse.json(body ?? { message: "Not now" }, { status });
          }),
        );
      }

      it("runs a version released since the unit before", async () => {
        attachMiniPar([420, 150, 8.33, 410, 140, 8.1], "a4cf12aa93b0");
        const recorded = versionsRecorded({ status: 200, body: releasedAs(DEFINITION, 2) });
        renderSitting();

        await measureAndTakeTheNext();

        expect(recorded).toMatchObject([{ definitionVersion: 1 }, { definitionVersion: 2 }]);
      });

      it("goes on with the version before when the server cannot answer", async () => {
        attachMiniPar([420, 150, 8.33, 410, 140, 8.1], "a4cf12aa93b0");
        const recorded = versionsRecorded({ status: 503 });
        renderSitting();

        await measureAndTakeTheNext();

        expect(askedAgain).toHaveBeenCalled();
        expect(recorded).toMatchObject([{ definitionVersion: 1 }, { definitionVersion: 1 }]);
      });
    });

    it("offers the sitting's runs for review once at least one is recorded", async () => {
      attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
      renderSitting();

      await captureThreePoints();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.sitting.review" }),
      );

      expect(
        await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
      ).toBeInTheDocument();
    });

    // A bench works on devices the operator never opened, so the end says where the run went.
    it("points at the device a finished run is kept on", async () => {
      attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
      server.mount(contract.iot.rejectCalibrationRun, {
        body: createCalibrationRun({ status: "rejected" }),
      });
      renderSitting();

      await captureThreePoints();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.sitting.review" }),
      );
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.review.reject" }),
      );

      expect(await screen.findByText(/iot\.calibration\.done\.keptOnDevice/)).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "iot.calibration.done.openDevice" })).toHaveAttribute(
        "href",
        `/en-US/platform/devices/${REGISTERED.id}/calibration`,
      );
    });

    // An Ambit's MAC costs a reboot to read, so that family is named by the operator instead.
    it("asks which device a unit is when the port cannot name it", async () => {
      attachMiniPar([420, 150, 8.33]);
      renderSitting();

      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

      expect(await screen.findByText("iot.calibration.sitting.whichDevice")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
    });

    // A MiniPAR reports no serial, so every one is named by hand; it still counts as done.
    it("counts a unit the operator named by hand", async () => {
      attachMiniPar([420, 150, 8.33]);
      renderSitting();

      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await userEvent.click(await screen.findByRole("radio", { name: /Bench MiniPAR/ }));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await answerThreePoints();

      expect(await screen.findByText("iot.calibration.sitting.recorded")).toBeInTheDocument();
      expect(screen.getByText("Bench MiniPAR")).toBeInTheDocument();
      expect(screen.getByText("iot.calibration.sitting.recordedOf")).toBeInTheDocument();
    });

    // Picking off the wrong side of the table is as easy by hand as by port, and only
    // catchable before the run.
    it("warns when the operator names a unit that already had its turn", async () => {
      attachMiniPar([420, 150, 8.33]);
      renderSitting();

      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await userEvent.click(await screen.findByRole("radio", { name: /Bench MiniPAR/ }));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await answerThreePoints();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.sitting.nextUnit" }),
      );
      expect(screen.queryByText("iot.calibration.sitting.alreadyDone")).toBeNull();

      await userEvent.click(await screen.findByRole("radio", { name: /Bench MiniPAR/ }));

      expect(await screen.findByText("iot.calibration.sitting.alreadyDone")).toBeInTheDocument();
    });
  });
});
