import { Logger } from "@nestjs/common";
import { StatusCodes } from "http-status-codes";

import type { BenchInstrumentDeclarationContent } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";
import type {
  CaptureProcedure,
  RigDeclarationRef,
} from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import type { CalibrationOutputSchema } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { calibrationDefinitions, calibrationRuns, eq, iotDevices } from "@repo/database";

import {
  AppError,
  assertFailure,
  assertSuccess,
  failure,
  success,
} from "../../../../common/utils/fp-utils";
import { NotificationDispatchService } from "../../../../notifications/application/services/notification-dispatch.service";
import { NotificationRepository } from "../../../../notifications/core/repositories/notification.repository";
import {
  calibrationDeliveries,
  calibrationNotifications,
  heardBy,
  seedCalibrationAudience,
} from "../../../../test/calibration-audience";
import type { CalibrationAudience } from "../../../../test/calibration-audience";
import { TestHarness } from "../../../../test/test-harness";
import { AWS_PORT } from "../../../core/ports/aws.port";
import type { AwsPort } from "../../../core/ports/aws.port";
import { IotBenchInstrumentDeclarationRepository } from "../../../core/repositories/iot-bench-instrument-declaration.repository";
import { IotCalibrationDefinitionRepository } from "../../../core/repositories/iot-calibration-definition.repository";
import { CreateCalibrationRunUseCase } from "./create-calibration-run";

const PROCEDURE: CaptureProcedure = {
  instruments: [{ role: "dut" }],
  steps: [
    {
      kind: "read",
      series: "par_sweep",
      read: [{ instrument: "dut", command: "get_par", as: "par_raw" }],
    },
    {
      kind: "read",
      series: "led_sweep",
      optional: true,
      read: [{ instrument: "dut", command: "get_par", as: "par_over_led" }],
    },
  ],
};

const OUTPUT_SCHEMA = {
  blocks: {
    par: { spec: { type: "number" as const } },
    led: { act: { type: "number" as const } },
  },
};

const PAYLOAD = { par_sweep: [{ par_raw: 148.2 }] };

/** One panel of the SPAD calibration: the spad protocol's reading and the card's typed value. */
const SPAD_PROCEDURE: CaptureProcedure = {
  instruments: [{ role: "dut" }],
  protocols: { spad: [{ label: "spad", spad: [[2, 3, 6], [-1]], protocol_repeats: 1 }] },
  steps: [
    {
      kind: "read",
      series: "panel_2",
      prompt: "Clamp panel 2",
      read: [
        { instrument: "dut", protocol: "spad", as: "spad" },
        { operator: "Panel 2's SPAD value", as: "spad_ref", type: "number" },
      ],
    },
  ],
};

const SPAD_OUTPUT_SCHEMA = {
  blocks: {
    spad: {
      offset: { type: "number" as const },
      scale: { type: "number" as const },
      yint: { type: "number" as const },
    },
  },
};

const SPAD_PAYLOAD = { panel_2: [{ spad: '{"sample":[{"absorbance":[]}]}', spad_ref: 7.8 }] };

const LIGHT_METER: BenchInstrumentDeclarationContent = {
  name: "Growth chamber light meter",
  identityCommand: "*IDN?",
  identityText: "ACME,LS-100,",
  baudRate: 9600,
  lineEnding: "lf",
  setpoints: [],
  readings: [{ name: "light_umol", unit: "umol/m2/s", command: "READ?", pattern: "^([0-9.]+)$" }],
  isReference: true,
  safeCommand: "ABORT",
};

describe("CreateCalibrationRunUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: CreateCalibrationRunUseCase;
  let definitionRepository: IotCalibrationDefinitionRepository;
  let userId: string;
  let deviceId: string;
  let definitionId: string;

  // The sandbox is an AWS boundary; what this use case owns is the event it
  // sends and how it maps what comes back onto the run.
  let awsPort: AwsPort;
  let sandboxResult: Awaited<ReturnType<AwsPort["invokeLambda"]>>;
  let sentEvent: {
    series?: unknown;
    params?: unknown;
    script?: unknown;
    outputSchema?: unknown;
  } | null;

  const createDefinition = async (overrides: Record<string, unknown> = {}) => {
    const definition = await definitionRepository.create(
      {
        family: "minipar",
        name: `PAR calibration ${crypto.randomUUID()}`,
        description: null,
        captureProcedure: PROCEDURE,
        script: "submit({})",
        outputSchema: OUTPUT_SCHEMA,
        minFirmwareVersion: null,
        ...overrides,
      },
      userId,
    );
    assertSuccess(definition);
    return definition.value[0].id;
  };

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Calibration Operator" });
    definitionRepository = testApp.module.get(IotCalibrationDefinitionRepository);
    awsPort = testApp.module.get(AWS_PORT);

    const device = await testApp.createIotDevice({ createdBy: userId, deviceType: "minipar" });
    deviceId = device.id;

    sentEvent = null;
    sandboxResult = success({
      statusCode: 200,
      payload: {
        status: "computed",
        blocks: { par: { status: "computed", coefficients: { spec: 1.19 } } },
      },
    });
    vi.spyOn(awsPort, "getCalibrationSandboxFunctionName").mockReturnValue("test-calibration");
    vi.spyOn(awsPort, "invokeLambda").mockImplementation((_functionName, payload) => {
      sentEvent = payload;
      return Promise.resolve(sandboxResult);
    });
    useCase = testApp.module.get(CreateCalibrationRunUseCase);

    definitionId = await createDefinition();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const run = (overrides: Record<string, unknown> = {}) =>
    useCase.execute({ deviceId, definitionId, payload: PAYLOAD, ...overrides }, userId);

  it("records a computed run and forwards the operator's params", async () => {
    const result = await run({ params: { lamp_serial: "K-42" } });

    assertSuccess(result);
    expect(result.value.status).toBe("computed");
    expect(result.value.blocks?.par.status).toBe("computed");
    expect(sentEvent?.params).toEqual({ lamp_serial: "K-42" });
  });

  it("records the sitting a run belongs to", async () => {
    const sittingId = crypto.randomUUID();

    const result = await run({ sittingId });

    assertSuccess(result);
    expect(result.value.sittingId).toBe(sittingId);
  });

  it("records no sitting for a run on one device", async () => {
    const result = await run();

    assertSuccess(result);
    expect(result.value.sittingId).toBeNull();
  });

  it("records a run of a draft as a test run, which names no version", async () => {
    const result = await run();

    assertSuccess(result);
    expect(result.value.definitionVersionId).toBeNull();
  });

  it("records the released version a run relied on", async () => {
    const versionId = await testApp.releaseCalibrationDefinition(definitionId, userId);

    const result = await run({ definitionVersion: 1 });

    assertSuccess(result);
    expect(result.value.definitionVersionId).toBe(versionId);
    expect(result.value.definitionVersion).toBe(1);
    expect(sentEvent).toMatchObject({ script: "submit({})", outputSchema: OUTPUT_SCHEMA });
  });

  // Version 2 is a draft that renames the captured series and changes the script and schema,
  // while Calibrate on a device keeps running version 1.
  describe("with a new version open as a draft", () => {
    const DRAFT_PROCEDURE: CaptureProcedure = {
      instruments: [{ role: "dut" }],
      steps: [
        {
          kind: "read",
          series: "par_counts",
          read: [{ instrument: "dut", command: "get_par", as: "counts" }],
        },
      ],
    };
    const DRAFT_SCHEMA: CalibrationOutputSchema = { blocks: { par: { gain: { type: "number" } } } };
    let versionOneId: string;

    beforeEach(async () => {
      versionOneId = await testApp.releaseCalibrationDefinition(definitionId, userId);
      assertSuccess(await definitionRepository.openDraft(definitionId));
      assertSuccess(
        await definitionRepository.update(definitionId, {
          captureProcedure: DRAFT_PROCEDURE,
          script: "submit({ v: 2 })",
          outputSchema: DRAFT_SCHEMA,
        }),
      );
    });

    it("runs the version the body names with that version's steps, script and schema", async () => {
      const result = await run({ definitionVersion: 1 });

      assertSuccess(result);
      expect(result.value.definitionVersionId).toBe(versionOneId);
      expect(result.value.definitionVersion).toBe(1);
      expect(sentEvent).toMatchObject({ script: "submit({})", outputSchema: OUTPUT_SCHEMA });
    });

    it("refuses a run that names no version once the draft it tried is released", async () => {
      const readings = { payload: { par_counts: [{ counts: 1480 }] } };
      assertSuccess(await run(readings));
      await testApp.releaseCalibrationDefinition(definitionId, userId);

      const result = await run(readings);

      assertFailure(result);
      expect(result.error.code).toBe("NO_OPEN_DRAFT");
      expect(result.error.statusCode).toBe(StatusCodes.BAD_REQUEST);
      const definition = await definitionRepository.findById(definitionId);
      assertSuccess(definition);
      expect(result.error.details).toEqual({ definitionName: definition.value?.name });
      const runs = await testApp.database
        .select({ versionId: calibrationRuns.definitionVersionId })
        .from(calibrationRuns)
        .where(eq(calibrationRuns.definitionId, definitionId));
      expect(runs).toEqual([{ versionId: null }]);
    });

    it("refuses a test run once the draft's range leaves the unit out, with the range it has now", async () => {
      const readings = { payload: { par_counts: [{ counts: 1480 }] } };
      assertSuccess(await run({ ...readings, firmwareVersion: "1.05" }));
      const edited = await definitionRepository.update(definitionId, {
        minFirmwareVersion: "1.06",
      });
      assertSuccess(edited);

      const outside = await run({ ...readings, firmwareVersion: "1.05" });
      const unreported = await run(readings);

      for (const result of [outside, unreported]) {
        assertFailure(result);
        expect(result.error.code).toBe("DRAFT_OUT_OF_RANGE");
        expect(result.error.statusCode).toBe(StatusCodes.BAD_REQUEST);
        expect(result.error.details).toEqual({
          definitionName: edited.value?.name,
          range: { minFirmwareVersion: "1.06", maxFirmwareVersion: null },
        });
      }
    });

    it("runs the draft as a test run when the body names no version", async () => {
      const result = await run({ payload: { par_counts: [{ counts: 1480 }] } });

      assertSuccess(result);
      expect(result.value.definitionVersionId).toBeNull();
      expect(result.value.definitionVersion).toBeNull();
      expect(sentEvent).toMatchObject({ script: "submit({ v: 2 })", outputSchema: DRAFT_SCHEMA });
    });

    it("checks the readings against the steps of the version it runs", async () => {
      const result = await run({ definitionVersion: 1, payload: { par_counts: [{ counts: 1 }] } });

      assertFailure(result);
      expect(result.error.statusCode).toBe(StatusCodes.BAD_REQUEST);
      expect(sentEvent).toBeNull();
    });

    it("refuses a version that is not released, the draft's own number included", async () => {
      const result = await run({ definitionVersion: 2 });

      assertFailure(result);
      expect(result.error.message).toBe("Version 2 of this calibration is not released");
      expect(sentEvent).toBeNull();
    });
  });

  describe("a numbered run's firmware range", () => {
    beforeEach(async () => {
      assertSuccess(
        await definitionRepository.update(definitionId, {
          minFirmwareVersion: "1.03",
          maxFirmwareVersion: "1.05",
        }),
      );
      await testApp.releaseCalibrationDefinition(definitionId, userId);
    });

    it("admits firmware at either edge of the version's range", async () => {
      assertSuccess(await run({ definitionVersion: 1, firmwareVersion: "1.03" }));
      assertSuccess(await run({ definitionVersion: 1, firmwareVersion: "1.05" }));
    });

    it("refuses firmware past the version's newest with the version route's code", async () => {
      const result = await run({ definitionVersion: 1, firmwareVersion: "1.06" });

      assertFailure(result);
      expect(result.error.code).toBe("FIRMWARE_OUT_OF_RANGE");
      expect(result.error.details).toEqual({
        firmwareVersion: "1.06",
        ranges: [{ version: 1, minFirmwareVersion: "1.03", maxFirmwareVersion: "1.05" }],
      });
    });

    it("refuses a unit that reports no firmware with the version route's code", async () => {
      const result = await run({ definitionVersion: 1 });

      assertFailure(result);
      expect(result.error.code).toBe("FIRMWARE_NOT_REPORTED");
      expect(result.error.details).toEqual({
        ranges: [{ version: 1, minFirmwareVersion: "1.03", maxFirmwareVersion: "1.05" }],
      });
      expect(sentEvent).toBeNull();
    });
  });

  it("accepts a payload missing only optional series", async () => {
    const result = await run();
    assertSuccess(result);
    expect(sentEvent?.series).toEqual(PAYLOAD);
  });

  it("refuses a payload missing a required series", async () => {
    const result = await run({ payload: { led_sweep: [{ par_over_led: 1 }] } });
    assertFailure(result);
    expect(result.error.message).toContain("missing required series");
  });

  it("refuses a payload carrying series the procedure cannot produce", async () => {
    const result = await run({ payload: { ...PAYLOAD, stray: [{ x: 1 }] } });
    assertFailure(result);
    expect(result.error.message).toContain("does not produce");
  });

  // A reading the operator took again travels beside its series so the discarded attempt
  // stays on the record. No procedure declares it, and refusing it would throw away the
  // whole session over the one point the operator corrected.
  it("accepts the retaken companion of a series the procedure declares", async () => {
    const result = await run({
      payload: { ...PAYLOAD, par_sweep_retaken: [{ par_raw: 1 }] },
    });
    assertSuccess(result);
  });

  // The same names become payload keys, dict keys and DataFrame columns, which only holds
  // if a row cannot arrive with a column its step never declared.
  it("refuses a row carrying a column the step does not record", async () => {
    const result = await run({ payload: { par_sweep: [{ par_raw: 148.2, temp: 21 }] } });
    assertFailure(result);
    expect(result.error.message).toContain("does not record: temp");
  });

  // The fit never sees a reading the operator took again; it stays on the record only.
  it("keeps retaken readings out of what the sandbox is sent", async () => {
    const payload = {
      par_sweep: [{ par_raw: 148.2 }],
      par_sweep_retaken: [{ par_raw: 12.0 }],
    };

    const result = await run({ payload });

    assertSuccess(result);
    expect(sentEvent?.series).toEqual({ par_sweep: [{ par_raw: 148.2 }] });
    expect(result.value.payload).toEqual(payload);
  });

  it("records the optional steps the bench skipped", async () => {
    const skippedSeries = [
      { series: "led_sweep", reason: 'instrument "emit_ref" is not connected' },
    ];

    const result = await run({ skippedSeries });

    assertSuccess(result);
    expect(result.value.skippedSeries).toEqual(skippedSeries);
  });

  it("records the bench instruments the run used, and a role it went without", async () => {
    const instruments = [
      {
        role: "par_ref",
        connected: true,
        model: "minipar-reference",
        identityLine: "MiniPAR,1.1,1.05 | NoName",
        acceptedByOperator: true,
      },
      { role: "emit_ref", connected: false },
    ];

    const result = await run({ instruments });

    assertSuccess(result);
    expect(result.value.instruments).toEqual(instruments);
  });

  describe("the declared instrument of a role", () => {
    let labId: string;
    let meterId: string;

    const declare = async (declaredBy: string, organizationId: string) => {
      const declared = await testApp.module
        .get(IotBenchInstrumentDeclarationRepository)
        .create(LIGHT_METER, declaredBy, organizationId);
      assertSuccess(declared);
      return declared.value.id;
    };

    const rigOf = (
      role: CaptureProcedure["instruments"][number],
    ): { captureProcedure: CaptureProcedure } => ({
      captureProcedure: { ...PROCEDURE, instruments: [{ role: "dut" }, role] },
    });

    const measuredWith = (declaration?: RigDeclarationRef) => [
      {
        role: "par_ref",
        connected: true as const,
        model: declaration ? `declared:${declaration.id}` : "minipar-reference",
        identityLine: "ACME,LS-100,SN0007,1.04",
        acceptedByOperator: false,
        ...(declaration && { declaration }),
      },
    ];

    const expectRefused = (result: Awaited<ReturnType<typeof run>>) => {
      assertFailure(result);
      expect(result.error.statusCode).toBe(StatusCodes.BAD_REQUEST);
      expect(result.error.code).toBe("RIG_INSTRUMENT_MISMATCH");
      expect(result.error.details).toEqual({ role: "par_ref" });
      expect(sentEvent).toBeNull();
    };

    beforeEach(async () => {
      labId = await testApp.createOrganization("Photosynthesis Lab");
      await testApp.addOrganizationMember(labId, userId);
      meterId = await declare(userId, labId);
      assertSuccess(
        await testApp.module
          .get(IotBenchInstrumentDeclarationRepository)
          .addRevision(meterId, { ...LIGHT_METER, safeCommand: "STOP" }, userId),
      );
      definitionId = await createDefinition(
        rigOf({ role: "par_ref", handshake: "ACME", declaration: { id: meterId, revision: 1 } }),
      );
    });

    it("records the revision the draft names, on a test run", async () => {
      const instruments = measuredWith({ id: meterId, revision: 1 });

      const result = await run({ instruments });

      assertSuccess(result);
      expect(result.value.instruments).toEqual(instruments);
    });

    it("refuses another revision of the instrument the role names", async () => {
      expectRefused(await run({ instruments: measuredWith({ id: meterId, revision: 2 }) }));
    });

    it("refuses another instrument the same lab declared", async () => {
      const otherId = await declare(userId, labId);

      expectRefused(await run({ instruments: measuredWith({ id: otherId, revision: 1 }) }));
    });

    it("refuses a built-in instrument for a role that names a declared one", async () => {
      expectRefused(await run({ instruments: measuredWith() }));
    });

    it("holds a run to the version it ran on, not to the draft opened since", async () => {
      await testApp.releaseCalibrationDefinition(definitionId, userId);
      await testApp.database
        .update(calibrationDefinitions)
        .set({
          version: 2,
          ...rigOf({
            role: "par_ref",
            handshake: "ACME",
            declaration: { id: meterId, revision: 2 },
          }),
        })
        .where(eq(calibrationDefinitions.id, definitionId));

      expectRefused(
        await run({
          definitionVersion: 1,
          instruments: measuredWith({ id: meterId, revision: 2 }),
        }),
      );
      assertSuccess(
        await run({
          definitionVersion: 1,
          instruments: measuredWith({ id: meterId, revision: 1 }),
        }),
      );
    });

    it("refuses a declared instrument for a role that names a built-in one", async () => {
      definitionId = await createDefinition(
        rigOf({ role: "par_ref", handshake: "MiniPAR", model: "minipar-reference" }),
      );

      expectRefused(await run({ instruments: measuredWith({ id: meterId, revision: 1 }) }));
    });

    it("refuses a declared instrument for a role the rig does not have", async () => {
      definitionId = await createDefinition();

      expectRefused(await run({ instruments: measuredWith({ id: meterId, revision: 1 }) }));
    });

    it("records an instrument of the operator's own organization for a role left open", async () => {
      definitionId = await createDefinition(rigOf({ role: "par_ref", handshake: "ACME" }));
      const instruments = measuredWith({ id: meterId, revision: 2 });

      const result = await run({ instruments });

      assertSuccess(result);
      expect(result.value.instruments).toEqual(instruments);
    });

    it("refuses an instrument of an organization the operator is not in, for a role left open", async () => {
      const strangerId = await testApp.createTestUser({ name: "Other Lab Operator" });
      const otherLabId = await testApp.createOrganization("Other Lab");
      await testApp.addOrganizationMember(otherLabId, strangerId);
      const strangersMeterId = await declare(strangerId, otherLabId);
      definitionId = await createDefinition(rigOf({ role: "par_ref", handshake: "ACME" }));

      const result = await run({
        instruments: measuredWith({ id: strangersMeterId, revision: 1 }),
      });

      assertFailure(result);
      expect(result.error.statusCode).toBe(StatusCodes.BAD_REQUEST);
      expect(result.error.message).toContain("par_ref");
      expect(sentEvent).toBeNull();
    });
  });

  it("records no bench instruments for a run that sent none", async () => {
    const result = await run();

    assertSuccess(result);
    expect(result.value.instruments).toBeNull();
  });

  it("records the unit's name before and after the run wrote it", async () => {
    const unitName = { before: "Bench-7", after: "Greenhouse PAR 7" };

    const result = await run({ unitName });

    assertSuccess(result);
    expect(result.value.unitName).toEqual(unitName);
  });

  it("records no unit name for a run that wrote none", async () => {
    const result = await run();

    assertSuccess(result);
    expect(result.value.unitName).toBeNull();
  });

  // The name is evidence of the write; the device comes from the request alone.
  it("records the run against the requested device whatever name the unit took", async () => {
    await testApp.createIotDevice({
      createdBy: userId,
      deviceType: "minipar",
      name: "Greenhouse PAR 7",
    });

    const result = await run({ unitName: { before: "Bench-7", after: "Greenhouse PAR 7" } });

    assertSuccess(result);
    expect(result.value.deviceId).toBe(deviceId);
  });

  // A definition with runs cannot be edited, so this record is the only place the
  // failing line ever appears to the script's author.
  it("keeps the script's traceback with a failed run", async () => {
    sandboxResult = success({
      statusCode: 200,
      payload: {
        status: "compute_failed",
        error: "KeyError: 'par_ref'",
        traceback: ['  File "<calibration-script>", line 3, in <module>', "KeyError: 'par_ref'"],
      },
    });

    const result = await run();

    assertSuccess(result);
    expect(result.value.status).toBe("compute_failed");
    expect(result.value.errorMessage).toContain("line 3");
  });

  describe("device identity", () => {
    let namedDeviceId: string;

    beforeEach(async () => {
      const device = await testApp.createIotDevice({
        createdBy: userId,
        deviceType: "minipar",
        serialNumber: "A4:CF:12:AA:93:B0",
      });
      namedDeviceId = device.id;
    });

    // Two units of one family on a bench: a session on the other one is refused, not
    // recorded against this device and later written to whichever is on the port.
    it("refuses a session on a unit other than this device", async () => {
      const result = await run({ deviceId: namedDeviceId, reportedSerial: "a4cf12aa93b1" });

      assertFailure(result);
      expect(result.error.message).toContain("reports serial");
      expect(result.error.code).toBe("UNIT_MISMATCH");
      expect(result.error.statusCode).toBe(StatusCodes.BAD_REQUEST);
      expect(result.error.details).toEqual({
        deviceSerial: "A4:CF:12:AA:93:B0",
        reportedSerial: "a4cf12aa93b1",
      });
    });

    it("accepts the unit's own identifier however its separators were written", async () => {
      const result = await run({ deviceId: namedDeviceId, reportedSerial: "a4cf12aa93b0" });

      assertSuccess(result);
    });

    // The unit reports its MAC, which nothing typed at registration can be held against.
    it.each(["minipar", "ambit", "ambyte"] as const)(
      "accepts any MAC from a unit of the %s family registered under a serial that is not one",
      async (family) => {
        const typed = await testApp.createIotDevice({
          createdBy: userId,
          deviceType: family,
          serialNumber: "LAB-07",
        });

        const result = await run({
          deviceId: typed.id,
          definitionId: await createDefinition({ family }),
          reportedSerial: "A4:CF:12:6B:3E:01",
        });

        assertSuccess(result);
      },
    );

    describe("a MultispeQ registered under its full Bluetooth address", () => {
      let multispeqId: string;
      let multispeqDefinitionId: string;

      beforeEach(async () => {
        const device = await testApp.createIotDevice({
          createdBy: userId,
          deviceType: "multispeq",
          serialNumber: "A0:B1:C2:D3:E4:F5",
        });
        multispeqId = device.id;
        multispeqDefinitionId = await createDefinition({ family: "multispeq" });
      });

      it.each(["a0:b1:c2:d3", "c2:d3:e4:f5"])(
        "accepts the four bytes %s it reports, at either end of its address",
        async (reportedSerial) => {
          const result = await run({
            deviceId: multispeqId,
            definitionId: multispeqDefinitionId,
            reportedSerial,
          });

          assertSuccess(result);
        },
      );

      it("refuses four bytes that fit neither end with UNIT_MISMATCH", async () => {
        const result = await run({
          deviceId: multispeqId,
          definitionId: multispeqDefinitionId,
          reportedSerial: "b1:c2:d3:e4",
        });

        assertFailure(result);
        expect(result.error.code).toBe("UNIT_MISMATCH");
      });
    });
  });

  describe("a MultispeQ's SPAD calibration", () => {
    let multispeqId: string;
    let spadDefinitionId: string;

    beforeEach(async () => {
      const device = await testApp.createIotDevice({
        createdBy: userId,
        deviceType: "multispeq",
        serialNumber: "0A:1B:2C:3D:4E:5F",
      });
      multispeqId = device.id;
      spadDefinitionId = await createDefinition({
        family: "multispeq",
        captureProcedure: SPAD_PROCEDURE,
        outputSchema: SPAD_OUTPUT_SCHEMA,
      });
      sandboxResult = success({
        statusCode: 200,
        payload: {
          status: "computed",
          blocks: {
            spad: {
              status: "computed",
              coefficients: { offset: -40, scale: 85.1235, yint: -1.07 },
            },
          },
        },
      });
    });

    const runSpad = (overrides: Record<string, unknown> = {}) =>
      useCase.execute(
        {
          deviceId: multispeqId,
          definitionId: spadDefinitionId,
          payload: SPAD_PAYLOAD,
          ...overrides,
        },
        userId,
      );

    it("records the SPAD fit a unit's panels computed", async () => {
      const result = await runSpad({ reportedSerial: "0a:1b:2c:3d" });

      assertSuccess(result);
      expect(result.value.status).toBe("computed");
      expect(result.value.blocks?.spad).toEqual({
        status: "computed",
        coefficients: { offset: -40, scale: 85.1235, yint: -1.07 },
      });
    });

    it("refuses the SPAD calibration on a device of another family", async () => {
      const result = await runSpad({ deviceId });

      assertFailure(result);
      expect(result.error.message).toContain('targets family "multispeq"');
      expect(sentEvent).toBeNull();
    });

    it("refuses a MultispeQ below the calibration's minimum firmware", async () => {
      const gated = await createDefinition({
        family: "multispeq",
        captureProcedure: SPAD_PROCEDURE,
        outputSchema: SPAD_OUTPUT_SCHEMA,
        minFirmwareVersion: "3.211",
      });

      const result = await runSpad({ definitionId: gated, firmwareVersion: "3.2" });

      assertFailure(result);
      expect(result.error.message).toContain("requires firmware 3.211");
      expect(sentEvent).toBeNull();
    });

    it("records a SPAD fit that failed its quality verdict as a failed run", async () => {
      sandboxResult = success({
        statusCode: 200,
        payload: {
          status: "computed",
          blocks: {
            spad: { status: "rejected", reason: "r² 0.912 is below 0.97" },
          },
        },
      });

      const result = await runSpad({ reportedSerial: "0a:1b:2c:3d" });

      assertSuccess(result);
      expect(result.value.status).toBe("compute_failed");
      expect(result.value.blocks?.spad.status).toBe("rejected");
    });
  });

  describe("bench reference", () => {
    it("refuses a run on a device marked as a bench reference, before the sandbox", async () => {
      const reference = await testApp.createIotDevice({
        createdBy: userId,
        deviceType: "minipar",
        serialNumber: "A4:CF:12:AA:93:B0",
        benchReferenceBy: userId,
      });

      const result = await run({ deviceId: reference.id });

      assertFailure(result);
      expect(result.error.code).toBe("BENCH_REFERENCE");
      expect(result.error.statusCode).toBe(StatusCodes.CONFLICT);
      expect(result.error.details).toEqual({ deviceSerial: "A4:CF:12:AA:93:B0" });
      expect(sentEvent).toBeNull();
    });

    it("runs once the mark is removed", async () => {
      const reference = await testApp.createIotDevice({
        createdBy: userId,
        deviceType: "minipar",
        benchReferenceBy: userId,
      });
      await testApp.database
        .update(iotDevices)
        .set({ benchReferenceAt: null, benchReferenceBy: null })
        .where(eq(iotDevices.id, reference.id));

      const result = await run({ deviceId: reference.id });

      assertSuccess(result);
      expect(result.value.status).toBe("computed");
    });
  });

  // The route guard authorizes the device, not the definition named in the body,
  // so an unreadable definition must be refused by the use case itself.
  it("refuses to run a definition the caller cannot read", async () => {
    await testApp.database
      .update(calibrationDefinitions)
      .set({ visibility: "private" })
      .where(eq(calibrationDefinitions.id, definitionId));
    const outsider = await testApp.createTestUser({ name: "Otto Outsider" });

    const result = await useCase.execute({ deviceId, definitionId, payload: PAYLOAD }, outsider);

    assertFailure(result);
    expect(result.error.statusCode).toBe(403);
    expect(sentEvent).toBeNull();
  });

  it("runs a public definition for someone outside its organization", async () => {
    const outsider = await testApp.createTestUser({ name: "Vera Visitor" });

    const result = await useCase.execute({ deviceId, definitionId, payload: PAYLOAD }, outsider);

    assertSuccess(result);
    expect(result.value.status).toBe("computed");
  });

  it("reports a missing definition or device as not found", async () => {
    const noDefinition = await run({ definitionId: crypto.randomUUID() });
    assertFailure(noDefinition);
    expect(noDefinition.error.statusCode).toBe(404);

    const noDevice = await run({ deviceId: crypto.randomUUID() });
    assertFailure(noDevice);
    expect(noDevice.error.statusCode).toBe(404);
  });

  it("refuses a device whose family the definition does not target", async () => {
    const ambit = await testApp.createIotDevice({ createdBy: userId, deviceType: "ambit" });
    const result = await run({ deviceId: ambit.id });
    assertFailure(result);
    expect(result.error.message).toContain("but the device is a");
  });

  it("records a script failure on the run rather than throwing it away", async () => {
    sandboxResult = success({
      statusCode: 200,
      payload: {
        status: "compute_failed",
        error: "Submitted blocks failed validation",
        reasons: ["Coefficient 'par.spec' is above the allowed maximum"],
      },
    });

    const result = await run();
    assertSuccess(result);
    expect(result.value.status).toBe("compute_failed");
    expect(result.value.errorMessage).toContain("above the allowed maximum");
  });

  it("fails a run where every block was rejected or skipped", async () => {
    sandboxResult = success({
      statusCode: 200,
      payload: {
        status: "computed",
        blocks: {
          par: { status: "rejected", reason: "R-squared below 0.99" },
          led: { status: "skipped", reason: "no reference connected" },
        },
      },
    });

    const result = await run();
    assertSuccess(result);
    expect(result.value.status).toBe("compute_failed");
    expect(result.value.errorMessage).toContain("No block produced coefficients");
    // The outcomes are kept: a reviewer needs to see why nothing computed.
    expect(result.value.blocks?.par.status).toBe("rejected");
  });

  it("records an unrecognized sandbox payload as an infrastructure error", async () => {
    sandboxResult = success({ statusCode: 200, payload: { unexpected: true } });

    const result = await run();
    assertSuccess(result);
    expect(result.value.status).toBe("error");
  });

  it("records an invoke failure as an infrastructure error", async () => {
    sandboxResult = failure(AppError.internal("Calibration sandbox Lambda is not configured"));

    const result = await run();
    assertSuccess(result);
    expect(result.value.status).toBe("error");
    expect(result.value.errorMessage).toContain("not configured");
  });

  describe("firmware gate", () => {
    it("refuses a device below the definition's minimum", async () => {
      const gated = await createDefinition({ minFirmwareVersion: "1.1.3" });
      const result = await run({ definitionId: gated, firmwareVersion: "1.1.2" });
      assertFailure(result);
      expect(result.error.message).toContain("requires firmware 1.1.3");
    });

    it("refuses a device that reports no version at all", async () => {
      const gated = await createDefinition({ minFirmwareVersion: "1.1.3" });
      const result = await run({ definitionId: gated });
      assertFailure(result);
      expect(result.error.message).toContain("did not report a version");
    });

    it("refuses a device past the definition's newest", async () => {
      const gated = await createDefinition({ maxFirmwareVersion: "1.05" });
      const result = await run({ definitionId: gated, firmwareVersion: "1.06" });
      assertFailure(result);
      expect(result.error.message).toBe(
        "This calibration applies up to firmware 1.05; the device reports 1.06",
      );
    });

    it("admits a device at or above the minimum", async () => {
      const gated = await createDefinition({ minFirmwareVersion: "1.1.3" });
      const result = await run({ definitionId: gated, firmwareVersion: "1.2.0" });
      assertSuccess(result);
    });

    // Firmware in the field carries release suffixes. Such a version used to be dropped
    // before it was ever sent, and the gate then refused the run for reporting nothing.
    it("admits a version that carries a release suffix", async () => {
      const gated = await createDefinition({ minFirmwareVersion: "1.1.3" });
      const result = await run({ definitionId: gated, firmwareVersion: "1.2.0-rc1" });
      assertSuccess(result);
    });
  });

  describe("notifications", () => {
    let audience: CalibrationAudience;
    let parSweepId: string;

    beforeEach(async () => {
      audience = await seedCalibrationAudience(testApp);
      parSweepId = await createDefinition({ name: "PAR sweep" });
      await testApp.releaseCalibrationDefinition(parSweepId, userId);
    });

    const runAsRequester = (sittingId?: string) =>
      useCase.execute(
        {
          deviceId: audience.deviceId,
          definitionId: parSweepId,
          definitionVersion: 1,
          payload: PAYLOAD,
          sittingId,
        },
        audience.requester,
      );

    const awaiting = (recipientId: string, deviceName = "Test device") => ({
      type: "calibration_run_awaiting_approval",
      recipientId,
      actorId: audience.requester,
      resourceType: "device",
      resourceId: audience.deviceId,
      params: { deviceName, definitionName: "PAR sweep" },
    });

    it("tells the owner and the device's managers, not the requester, and queues their emails", async () => {
      assertSuccess(await runAsRequester());

      expect(await calibrationNotifications(testApp, audience)).toEqual(
        heardBy(audience, ["owner", "manager"], (recipientId) => awaiting(recipientId)),
      );
      expect(await calibrationDeliveries(testApp, audience)).toEqual(
        heardBy(audience, ["owner", "manager"], () => ({
          type: "calibration_run_awaiting_approval",
          status: "pending",
        })),
      );
    });

    it("tells them once about two units of one sitting", async () => {
      const sittingId = crypto.randomUUID();

      assertSuccess(await runAsRequester(sittingId));
      assertSuccess(await runAsRequester(sittingId));

      expect(await calibrationNotifications(testApp, audience)).toEqual(
        heardBy(audience, ["owner", "manager"], (recipientId) => awaiting(recipientId)),
      );
    });

    // A test run cannot be approved, so nobody is asked to.
    it("tells nobody about a test run of a draft", async () => {
      const draftId = await createDefinition({ name: "PAR sweep draft" });

      const result = await useCase.execute(
        { deviceId: audience.deviceId, definitionId: draftId, payload: PAYLOAD },
        audience.requester,
      );

      assertSuccess(result);
      expect(result.value.status).toBe("computed");
      expect(await calibrationNotifications(testApp, audience)).toEqual(
        heardBy(audience, [], () => null),
      );
    });

    it("tells nobody about a run the script failed", async () => {
      sandboxResult = success({
        statusCode: 200,
        payload: { status: "compute_failed", error: "Submitted blocks failed validation" },
      });

      const result = await runAsRequester();

      assertSuccess(result);
      expect(result.value.status).toBe("compute_failed");
      expect(await calibrationNotifications(testApp, audience)).toEqual(
        heardBy(audience, [], awaiting),
      );
    });

    it("names a nameless device by its serial number", async () => {
      audience = await seedCalibrationAudience(testApp, {
        name: null,
        serialNumber: "MINIPAR-0042",
      });

      assertSuccess(await runAsRequester());

      expect(await calibrationNotifications(testApp, audience)).toEqual(
        heardBy(audience, ["owner", "manager"], (recipientId) =>
          awaiting(recipientId, "MINIPAR-0042"),
        ),
      );
    });

    it("stores the row but queues no email for a manager who switched the category off", async () => {
      assertSuccess(
        await testApp.module
          .get(NotificationRepository)
          .upsertPreference(audience.manager, "devices_and_calibration", "email", false),
      );

      assertSuccess(await runAsRequester());

      expect(await calibrationNotifications(testApp, audience)).toEqual(
        heardBy(audience, ["owner", "manager"], (recipientId) => awaiting(recipientId)),
      );
      expect(await calibrationDeliveries(testApp, audience)).toEqual(
        heardBy(audience, ["owner"], () => ({
          type: "calibration_run_awaiting_approval",
          status: "pending",
        })),
      );
    });

    it("still returns the computed run and logs when the notification fails", async () => {
      vi.spyOn(testApp.module.get(NotificationDispatchService), "dispatch").mockResolvedValue(
        failure(AppError.internal("Database unavailable")),
      );
      const error = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);

      const result = await runAsRequester();

      assertSuccess(result);
      expect(result.value.status).toBe("computed");
      expect(result.value.requestedBy).toBe(audience.requester);
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: "createCalibrationRun",
          runId: result.value.id,
          deviceId: audience.deviceId,
        }),
      );
    });
  });
});
