import { StatusCodes } from "http-status-codes";

import type { CaptureProcedure } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import type { CalibrationBlocks } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { calibrationDefinitions, calibrationRuns, eq, iotDevices } from "@repo/database";

import { assertFailure, assertSuccess } from "../../../../common/utils/fp-utils";
import {
  calibrationDeliveries,
  calibrationNotifications,
  heardBy,
  seedCalibrationAudience,
} from "../../../../test/calibration-audience";
import type { CalibrationAudience } from "../../../../test/calibration-audience";
import { TestHarness } from "../../../../test/test-harness";
import { IotCalibrationDefinitionRepository } from "../../../core/repositories/iot-calibration-definition.repository";
import { CreateExternalCalibrationRunUseCase } from "./create-external-calibration-run";

const PROCEDURE: CaptureProcedure = {
  instruments: [{ role: "dut" }],
  steps: [
    {
      kind: "read",
      series: "par_sweep",
      read: [{ instrument: "dut", command: "get_par", as: "par_raw" }],
    },
  ],
};

const OUTPUT_SCHEMA = {
  blocks: { par: { spec: { type: "number" as const, min: 0.05, max: 100.0 } } },
};

describe("CreateExternalCalibrationRunUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: CreateExternalCalibrationRunUseCase;
  let userId: string;
  let deviceId: string;
  let definitionId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Bench Operator" });
    useCase = testApp.module.get(CreateExternalCalibrationRunUseCase);

    const device = await testApp.createIotDevice({ createdBy: userId, deviceType: "minipar" });
    deviceId = device.id;

    const definition = await testApp.module.get(IotCalibrationDefinitionRepository).create(
      {
        family: "minipar",
        name: `PAR calibration ${crypto.randomUUID()}`,
        description: null,
        captureProcedure: PROCEDURE,
        script: "submit({})",
        outputSchema: OUTPUT_SCHEMA,
        minFirmwareVersion: "1.1.3",
      },
      userId,
    );
    assertSuccess(definition);
    definitionId = definition.value[0].id;
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const submit = (overrides: Record<string, unknown> = {}) =>
    useCase.execute(
      {
        deviceId,
        definitionId,
        blocks: { par: { status: "computed", coefficients: { spec: 1.19 } } },
        ...overrides,
      },
      userId,
    );

  it("records a bench-computed run without invoking the sandbox", async () => {
    const result = await submit();

    assertSuccess(result);
    expect(result.value.status).toBe("computed");
    expect(result.value.inputSource).toBe("external_bench");
    expect(result.value.finishedAt).not.toBeNull();
  });

  it("records the sitting a bench tool named, and none when it named none", async () => {
    const sittingId = crypto.randomUUID();

    const inSitting = await submit({ sittingId });
    const alone = await submit();

    assertSuccess(inSitting);
    expect(inSitting.value.sittingId).toBe(sittingId);
    assertSuccess(alone);
    expect(alone.value.sittingId).toBeNull();
  });

  // The Ambit bench tool uploads here, so a calibration never released takes test runs.
  it("records a submission against a calibration never released as a test run", async () => {
    const result = await submit();

    assertSuccess(result);
    expect(result.value.definitionVersionId).toBeNull();
  });

  it("records the released version a submission relied on", async () => {
    const versionId = await testApp.releaseCalibrationDefinition(definitionId, userId);

    const result = await submit();

    assertSuccess(result);
    expect(result.value.definitionVersionId).toBe(versionId);
    expect(result.value.definitionVersion).toBe(1);
  });

  // A bench tool drives the unit with its own drivers, so no version's range applies to it.
  it("records a released version for firmware outside its range", async () => {
    const definitionRepository = testApp.module.get(IotCalibrationDefinitionRepository);
    assertSuccess(await definitionRepository.update(definitionId, { maxFirmwareVersion: "1.1.4" }));
    const versionId = await testApp.releaseCalibrationDefinition(definitionId, userId);

    const result = await submit({ firmwareVersion: "2.0.0" });

    assertSuccess(result);
    expect(result.value.definitionVersionId).toBe(versionId);
  });

  // A bench tool works from released calibrations, so opening a new version leaves its runs
  // approvable: with no number named, the run records the latest release and its checks.
  it("records the latest released version while a new version is open", async () => {
    const definitionRepository = testApp.module.get(IotCalibrationDefinitionRepository);
    const versionId = await testApp.releaseCalibrationDefinition(definitionId, userId);
    assertSuccess(await definitionRepository.openDraft(definitionId));
    assertSuccess(
      await definitionRepository.update(definitionId, {
        outputSchema: { blocks: { par: { gain: { type: "number" } } } },
      }),
    );

    const result = await submit();

    assertSuccess(result);
    expect(result.value.definitionVersionId).toBe(versionId);
    expect(result.value.definitionVersion).toBe(1);
  });

  // The range does not apply to a named version either: the tool's own drivers ran it.
  it("records the version a submission names, checked against that version", async () => {
    const definitionRepository = testApp.module.get(IotCalibrationDefinitionRepository);
    assertSuccess(await definitionRepository.update(definitionId, { maxFirmwareVersion: "1.1.4" }));
    const versionId = await testApp.releaseCalibrationDefinition(definitionId, userId);
    assertSuccess(await definitionRepository.openDraft(definitionId));
    assertSuccess(
      await definitionRepository.update(definitionId, {
        maxFirmwareVersion: null,
        outputSchema: { blocks: { par: { gain: { type: "number" } } } },
      }),
    );
    await testApp.releaseCalibrationDefinition(definitionId, userId);

    const result = await submit({ definitionVersion: 1, firmwareVersion: "2.0.0" });

    assertSuccess(result);
    expect(result.value.definitionVersionId).toBe(versionId);
    expect(result.value.definitionVersion).toBe(1);
  });

  it("refuses a version that is not released", async () => {
    await testApp.releaseCalibrationDefinition(definitionId, userId);
    assertSuccess(
      await testApp.module.get(IotCalibrationDefinitionRepository).openDraft(definitionId),
    );

    const result = await submit({ definitionVersion: 2 });

    assertFailure(result);
    expect(result.error.statusCode).toBe(400);
    expect(result.error.message).toBe("Version 2 of this calibration is not released");
  });

  it("re-validates submitted blocks against the definition's bounds", async () => {
    const result = await submit({
      blocks: { par: { status: "computed", coefficients: { spec: 250 } } },
    });

    assertFailure(result);
    expect(result.error.message).toContain("is 250, above the allowed maximum 100");
    expect(result.error.code).toBe("OUTPUT_SCHEMA_FAILED");
    expect(result.error.details).toEqual({
      checks: [
        expect.objectContaining({
          code: "COEFFICIENT_ABOVE_MAX",
          values: { coefficient: "par.spec", value: 250, max: 100 },
        }),
      ],
    });
  });

  it("refuses a submission whose blocks all failed or were skipped", async () => {
    const result = await submit({
      blocks: { par: { status: "rejected", reason: "R-squared below 0.99" } },
    });

    assertFailure(result);
    expect(result.error.message).toContain("No submitted block produced coefficients");
  });

  // The route guard authorizes the device, not the definition named in the body.
  it("refuses a submission against a definition the caller cannot read", async () => {
    await testApp.database
      .update(calibrationDefinitions)
      .set({ visibility: "private" })
      .where(eq(calibrationDefinitions.id, definitionId));
    const outsider = await testApp.createTestUser({ name: "Otto Outsider" });

    const result = await useCase.execute(
      {
        deviceId,
        definitionId,
        blocks: { par: { status: "computed", coefficients: { spec: 1.19 } } },
      },
      outsider,
    );

    assertFailure(result);
    expect(result.error.statusCode).toBe(403);
  });

  it("reports a missing definition or device as not found", async () => {
    const noDefinition = await submit({ definitionId: crypto.randomUUID() });
    assertFailure(noDefinition);
    expect(noDefinition.error.statusCode).toBe(404);

    const noDevice = await submit({ deviceId: crypto.randomUUID() });
    assertFailure(noDevice);
    expect(noDevice.error.statusCode).toBe(404);
  });

  it("refuses a device marked as a bench reference, and records no run", async () => {
    const reference = await testApp.createIotDevice({
      createdBy: userId,
      deviceType: "minipar",
      serialNumber: "A4:CF:12:AA:93:B0",
      benchReferenceBy: userId,
    });

    const result = await submit({ deviceId: reference.id });

    assertFailure(result);
    expect(result.error.code).toBe("BENCH_REFERENCE");
    expect(result.error.statusCode).toBe(StatusCodes.CONFLICT);
    expect(result.error.details).toEqual({ deviceSerial: "A4:CF:12:AA:93:B0" });
    const runs = await testApp.database
      .select()
      .from(calibrationRuns)
      .where(eq(calibrationRuns.deviceId, reference.id));
    expect(runs).toHaveLength(0);
  });

  it("records a run once the mark is removed", async () => {
    const reference = await testApp.createIotDevice({
      createdBy: userId,
      deviceType: "minipar",
      benchReferenceBy: userId,
    });
    await testApp.database
      .update(iotDevices)
      .set({ benchReferenceAt: null, benchReferenceBy: null })
      .where(eq(iotDevices.id, reference.id));

    const result = await submit({ deviceId: reference.id });

    assertSuccess(result);
    expect(result.value.status).toBe("computed");
  });

  it("refuses a device whose family the definition does not target", async () => {
    const ambit = await testApp.createIotDevice({ createdBy: userId, deviceType: "ambit" });
    const result = await submit({ deviceId: ambit.id });

    assertFailure(result);
    expect(result.error.message).toContain("but the device is a");
  });

  /**
   * This is the import path for bench runs the platform never watched, and
   * historical ones legitimately predate a minimum set later, so the firmware
   * gate that guards live capture deliberately does not apply here.
   */
  it("admits a historical run from firmware below the definition's minimum", async () => {
    const result = await submit({ firmwareVersion: "1.0.0" });
    assertSuccess(result);
    expect(result.value.firmwareVersion).toBe("1.0.0");
  });

  describe("notifications", () => {
    let audience: CalibrationAudience;
    let parSweepId: string;

    beforeEach(async () => {
      audience = await seedCalibrationAudience(testApp);
      const definition = await testApp.module.get(IotCalibrationDefinitionRepository).create(
        {
          family: "minipar",
          name: "PAR sweep",
          description: null,
          captureProcedure: PROCEDURE,
          script: "submit({})",
          outputSchema: OUTPUT_SCHEMA,
          minFirmwareVersion: null,
        },
        userId,
      );
      assertSuccess(definition);
      parSweepId = definition.value[0].id;
      await testApp.releaseCalibrationDefinition(parSweepId, userId);
    });

    const submitAsRequester = (blocks: CalibrationBlocks, sittingId?: string) =>
      useCase.execute(
        { deviceId: audience.deviceId, definitionId: parSweepId, blocks, sittingId },
        audience.requester,
      );

    it("tells the owner and the device's managers, not the requester, and queues their emails", async () => {
      assertSuccess(
        await submitAsRequester({ par: { status: "computed", coefficients: { spec: 1.19 } } }),
      );

      expect(await calibrationNotifications(testApp, audience)).toEqual(
        heardBy(audience, ["owner", "manager"], (recipientId) => ({
          type: "calibration_run_awaiting_approval",
          recipientId,
          actorId: audience.requester,
          resourceType: "device",
          resourceId: audience.deviceId,
          params: { deviceName: "Test device", definitionName: "PAR sweep" },
        })),
      );
      expect(await calibrationDeliveries(testApp, audience)).toEqual(
        heardBy(audience, ["owner", "manager"], () => ({
          type: "calibration_run_awaiting_approval",
          status: "pending",
        })),
      );
    });

    it("tells them once about two units a bench tool submitted in one sitting", async () => {
      const sittingId = crypto.randomUUID();
      const blocks = { par: { status: "computed" as const, coefficients: { spec: 1.19 } } };

      assertSuccess(await submitAsRequester(blocks, sittingId));
      assertSuccess(await submitAsRequester(blocks, sittingId));

      expect(await calibrationNotifications(testApp, audience)).toEqual(
        heardBy(audience, ["owner", "manager"], (recipientId) => ({
          type: "calibration_run_awaiting_approval",
          recipientId,
          actorId: audience.requester,
          resourceType: "device",
          resourceId: audience.deviceId,
          params: { deviceName: "Test device", definitionName: "PAR sweep" },
        })),
      );
      expect(await calibrationDeliveries(testApp, audience)).toEqual(
        heardBy(audience, ["owner", "manager"], () => ({
          type: "calibration_run_awaiting_approval",
          status: "pending",
        })),
      );
    });

    // A test run cannot be approved, so nobody is asked to.
    it("tells nobody about a submission against a calibration never released", async () => {
      const draft = await testApp.module.get(IotCalibrationDefinitionRepository).create(
        {
          family: "minipar",
          name: "PAR sweep draft",
          description: null,
          captureProcedure: PROCEDURE,
          script: "submit({})",
          outputSchema: OUTPUT_SCHEMA,
          minFirmwareVersion: null,
        },
        userId,
      );
      assertSuccess(draft);

      const result = await useCase.execute(
        {
          deviceId: audience.deviceId,
          definitionId: draft.value[0].id,
          blocks: { par: { status: "computed", coefficients: { spec: 1.19 } } },
        },
        audience.requester,
      );

      assertSuccess(result);
      expect(await calibrationNotifications(testApp, audience)).toEqual(
        heardBy(audience, [], () => null),
      );
    });

    it("tells nobody about a submission it refused", async () => {
      assertFailure(
        await submitAsRequester({ par: { status: "skipped", reason: "no reference connected" } }),
      );

      expect(await calibrationNotifications(testApp, audience)).toEqual(
        heardBy(audience, [], () => null),
      );
    });
  });
});
