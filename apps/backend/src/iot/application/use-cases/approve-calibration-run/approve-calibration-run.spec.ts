import { Logger } from "@nestjs/common";
import { readFileSync } from "fs";
import { resolve } from "path";

import type { CaptureProcedure } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import { zCalibrationOutputSchema } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type {
  CalibrationBlocks,
  CalibrationOutputSchema,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { AppError, assertFailure, assertSuccess, failure } from "../../../../common/utils/fp-utils";
import { NotificationDispatchService } from "../../../../notifications/application/services/notification-dispatch.service";
import {
  calibrationDeliveries,
  calibrationNotifications,
  heardBy,
  seedCalibrationAudience,
} from "../../../../test/calibration-audience";
import type { CalibrationAudience } from "../../../../test/calibration-audience";
import { TestHarness } from "../../../../test/test-harness";
import { IotCalibrationDefinitionRepository } from "../../../core/repositories/iot-calibration-definition.repository";
import { IotCalibrationRunRepository } from "../../../core/repositories/iot-calibration-run.repository";
import { ApproveCalibrationRunUseCase } from "./approve-calibration-run";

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
  blocks: {
    par: { spec: { type: "number" as const, min: 0.05, max: 100.0 } },
    led: { act: { type: "number" as const } },
  },
};

// The seeded Ambit factory calibration's bounds, from the file the seed reads.
const SEEDED_AMBIT_OUTPUT_SCHEMA = zCalibrationOutputSchema.parse(
  JSON.parse(
    readFileSync(
      resolve(
        import.meta.dirname,
        "../../../../../../../packages/database/scripts/seed/ambit_factory_calibration_output_schema.json",
      ),
      "utf-8",
    ),
  ),
);

describe("ApproveCalibrationRunUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: ApproveCalibrationRunUseCase;
  let runRepository: IotCalibrationRunRepository;
  let userId: string;
  let deviceId: string;
  let definitionId: string;
  let definitionVersionId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Calibration Reviewer" });
    useCase = testApp.module.get(ApproveCalibrationRunUseCase);
    runRepository = testApp.module.get(IotCalibrationRunRepository);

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
        minFirmwareVersion: null,
      },
      userId,
    );
    assertSuccess(definition);
    definitionId = definition.value[0].id;
    definitionVersionId = await testApp.releaseCalibrationDefinition(definitionId, userId);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const seedRun = async (
    blocks: CalibrationBlocks,
    status: "computed" | "running" = "computed",
  ) => {
    const created = await runRepository.create({
      definitionId,
      definitionVersionId,
      deviceId,
      requestedBy: userId,
      inputSource: "bench_wizard",
      status: "running",
    });
    assertSuccess(created);
    if (status === "computed") {
      const saved = await runRepository.saveResult(created.value.id, {
        status: "computed",
        blocks,
      });
      assertSuccess(saved);
    }
    return created.value.id;
  };

  const seedReviewer = async () => {
    const reviewerId = await testApp.createTestUser({ name: "Second Reviewer" });
    await testApp.addResourceGrant({
      resourceType: "device",
      resourceId: deviceId,
      granteeType: "user",
      granteeId: reviewerId,
      role: "admin",
    });
    return reviewerId;
  };

  const PARTIAL: CalibrationBlocks = {
    par: { status: "computed", coefficients: { spec: 1.19 } },
    led: { status: "skipped", reason: "no reference connected" },
  };

  it("applies only the computed blocks of a partial session", async () => {
    const runId = await seedRun(PARTIAL);

    const approved = await useCase.execute(runId, userId);

    assertSuccess(approved);
    expect(Object.keys(approved.value.blocks)).toEqual(["par"]);
    expect(approved.value.blocks.par.coefficients).toEqual({ spec: 1.19 });
    expect(approved.value.supersededAt).toBeNull();
  });

  it("supersedes the previous active calibration", async () => {
    const first = await useCase.execute(await seedRun(PARTIAL), userId);
    assertSuccess(first);

    const second = await useCase.execute(await seedRun(PARTIAL), userId);
    assertSuccess(second);

    const history = await runRepository.listCalibrationSummariesByDevice(deviceId);
    assertSuccess(history);
    expect(history.value.filter((row) => row.supersededAt === null).map((row) => row.id)).toEqual([
      second.value.id,
    ]);
  });

  // Two reviewers can open the same run. The status is read before the transaction opens,
  // so without the transaction re-asserting it, both decisions would land and the run
  // could end up rejected with an active calibration still standing behind it.
  it("lets only one of two reviewers approving the same run at once take effect", async () => {
    const runId = await seedRun(PARTIAL);
    const otherReviewer = await seedReviewer();

    const [first, second] = await Promise.all([
      useCase.execute(runId, userId),
      useCase.execute(runId, otherReviewer),
    ]);

    const applied = [first, second].filter((outcome) => outcome.isSuccess());
    expect(applied).toHaveLength(1);

    const calibrations = await runRepository.listCalibrationSummariesByDevice(deviceId);
    assertSuccess(calibrations);
    expect(calibrations.value).toHaveLength(1);
  });

  describe("a run that was already reviewed", () => {
    it("answers the same reviewer with the calibration they approved, and applies nothing twice", async () => {
      const runId = await seedRun(PARTIAL);
      const first = await useCase.execute(runId, userId);
      assertSuccess(first);

      const second = await useCase.execute(runId, userId);

      assertSuccess(second);
      expect(second.value).toEqual(first.value);
      const calibrations = await runRepository.listCalibrationSummariesByDevice(deviceId);
      assertSuccess(calibrations);
      expect(calibrations.value.map((row) => row.id)).toEqual([first.value.id]);
    });

    it("answers both of one reviewer's approvals that arrive at once with the same calibration", async () => {
      const runId = await seedRun(PARTIAL);

      const [first, second] = await Promise.all([
        useCase.execute(runId, userId),
        useCase.execute(runId, userId),
      ]);

      assertSuccess(first);
      assertSuccess(second);
      expect(second.value.id).toBe(first.value.id);
      const calibrations = await runRepository.listCalibrationSummariesByDevice(deviceId);
      assertSuccess(calibrations);
      expect(calibrations.value).toHaveLength(1);
    });

    it("answers with a calibration that a later approval superseded in between", async () => {
      const runId = await seedRun(PARTIAL);
      const first = await useCase.execute(runId, userId);
      assertSuccess(first);
      const later = await useCase.execute(await seedRun(PARTIAL), userId);
      assertSuccess(later);

      const again = await useCase.execute(runId, userId);

      assertSuccess(again);
      expect(again.value.id).toBe(first.value.id);
      expect(again.value.supersededAt).not.toBeNull();
      const history = await runRepository.listCalibrationSummariesByDevice(deviceId);
      assertSuccess(history);
      expect(history.value.map((row) => row.id)).toEqual([later.value.id, first.value.id]);
    });

    it("refuses another reviewer", async () => {
      const runId = await seedRun(PARTIAL);
      const otherReviewer = await seedReviewer();
      assertSuccess(await useCase.execute(runId, userId));

      const result = await useCase.execute(runId, otherReviewer);

      assertFailure(result);
      expect(result.error.message).toContain("Only a computed run can be approved");
    });

    it("refuses to approve a run the same reviewer rejected", async () => {
      const runId = await seedRun(PARTIAL);
      assertSuccess(await runRepository.reject(runId, userId));

      const result = await useCase.execute(runId, userId);

      assertFailure(result);
      expect(result.error.message).toContain("Only a computed run can be approved");
      const history = await runRepository.listCalibrationSummariesByDevice(deviceId);
      assertSuccess(history);
      expect(history.value).toEqual([]);
    });
  });

  it("refuses a run that is not computed", async () => {
    const result = await useCase.execute(await seedRun(PARTIAL, "running"), userId);
    assertFailure(result);
    expect(result.error.message).toContain("Only a computed run can be approved");
  });

  // A test run tried a draft that may still change, so nothing may rely on what it fitted.
  it("refuses a test run with its reason code, without naming the calibration", async () => {
    const created = await runRepository.create({
      definitionId,
      definitionVersionId: null,
      deviceId,
      requestedBy: userId,
      inputSource: "bench_wizard",
      status: "running",
    });
    assertSuccess(created);
    assertSuccess(
      await runRepository.saveResult(created.value.id, { status: "computed", blocks: PARTIAL }),
    );

    const result = await useCase.execute(created.value.id, userId);

    assertFailure(result);
    expect(result.error.code).toBe("TEST_RUN_NOT_APPROVABLE");
    expect(result.error.statusCode).toBe(400);
    expect(result.error.details).toEqual({});
    const history = await runRepository.listCalibrationSummariesByDevice(deviceId);
    assertSuccess(history);
    expect(history.value).toEqual([]);
  });

  it("refuses a run whose blocks all failed or were skipped", async () => {
    const runId = await seedRun({
      par: { status: "rejected", reason: "R-squared below 0.99" },
      led: { status: "skipped", reason: "no reference connected" },
    });

    const result = await useCase.execute(runId, userId);
    assertFailure(result);
    expect(result.error.message).toContain("no coefficients to apply");
  });

  // Intake validated these, but the definition's bounds are what a coefficient
  // is about to be trusted against, so approval re-checks them.
  it("refuses blocks that no longer satisfy the definition's bounds", async () => {
    const runId = await seedRun({
      par: { status: "computed", coefficients: { spec: 250 } },
      led: { status: "skipped", reason: "no reference connected" },
    });

    const result = await useCase.execute(runId, userId);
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

  // Version 2 tightens the bound to 2; the run waiting on version 1 is judged by version 1.
  describe("a run waiting while a newer version is released", () => {
    const TIGHTER_SCHEMA: CalibrationOutputSchema = {
      blocks: {
        par: { spec: { type: "number", min: 0.05, max: 2 } },
        led: { act: { type: "number" } },
      },
    };
    const WITHIN_VERSION_ONE: CalibrationBlocks = {
      par: { status: "computed", coefficients: { spec: 42 } },
      led: { status: "skipped", reason: "no reference connected" },
    };

    const releaseVersionTwo = async () => {
      const definitionRepository = testApp.module.get(IotCalibrationDefinitionRepository);
      assertSuccess(await definitionRepository.openDraft(definitionId));
      assertSuccess(
        await definitionRepository.update(definitionId, { outputSchema: TIGHTER_SCHEMA }),
      );
      assertSuccess(await definitionRepository.release(definitionId, userId));
    };

    it("is approved against its own version's output schema", async () => {
      const runId = await seedRun(WITHIN_VERSION_ONE);
      await releaseVersionTwo();

      const approved = await useCase.execute(runId, userId);

      assertSuccess(approved);
      expect(approved.value.blocks.par.coefficients).toEqual({ spec: 42 });
    });

    it("is approved against its own version while the next one is still a draft", async () => {
      const runId = await seedRun(WITHIN_VERSION_ONE);
      const definitionRepository = testApp.module.get(IotCalibrationDefinitionRepository);
      assertSuccess(await definitionRepository.openDraft(definitionId));
      assertSuccess(
        await definitionRepository.update(definitionId, { outputSchema: TIGHTER_SCHEMA }),
      );

      assertSuccess(await useCase.execute(runId, userId));
    });
  });

  // The unit refuses a PAR slope of 0 at the write, so approval refuses it first.
  it("refuses a PAR slope of 0 under the seeded Ambit calibration's bounds", async () => {
    const ambit = await testApp.createIotDevice({ createdBy: userId, deviceType: "ambit" });
    const definition = await testApp.module.get(IotCalibrationDefinitionRepository).create(
      {
        family: "ambit",
        name: `Ambit factory calibration ${crypto.randomUUID()}`,
        description: null,
        captureProcedure: PROCEDURE,
        script: "submit({})",
        outputSchema: SEEDED_AMBIT_OUTPUT_SCHEMA,
        minFirmwareVersion: "1.2.0",
      },
      userId,
    );
    assertSuccess(definition);
    const ambitDefinitionId = definition.value[0].id;

    const created = await runRepository.create({
      definitionId: ambitDefinitionId,
      definitionVersionId: await testApp.releaseCalibrationDefinition(ambitDefinitionId, userId),
      deviceId: ambit.id,
      requestedBy: userId,
      inputSource: "bench_wizard",
      status: "running",
    });
    assertSuccess(created);
    const saved = await runRepository.saveResult(created.value.id, {
      status: "computed",
      blocks: {
        par: { status: "computed", coefficients: { slope: 0, intercept: 7.5 } },
        led: { status: "skipped", reason: "no reference connected" },
        baseline: { status: "skipped", reason: "not covered" },
      },
    });
    assertSuccess(saved);

    const result = await useCase.execute(created.value.id, userId);

    assertFailure(result);
    expect(result.error.message).toContain(
      "Coefficient 'par.slope' is 0, below the allowed minimum 0.000001",
    );
  });

  it("refuses a caller without manage rights on the device", async () => {
    const runId = await seedRun(PARTIAL);
    const outsider = await testApp.createTestUser({ name: "Otto Outsider" });

    const result = await useCase.execute(runId, outsider);
    assertFailure(result);
    expect(result.error.statusCode).toBe(403);
  });

  it("reports a missing run rather than failing opaquely", async () => {
    const result = await useCase.execute(crypto.randomUUID(), userId);
    assertFailure(result);
    expect(result.error.statusCode).toBe(404);
  });

  describe("notifications", () => {
    let audience: CalibrationAudience;
    let definitionName: string;

    beforeEach(async () => {
      audience = await seedCalibrationAudience(testApp);
      // Only someone who can work on the device starts a run, so the requester holds Can edit.
      await testApp.addResourceGrant({
        resourceType: "device",
        resourceId: audience.deviceId,
        granteeType: "user",
        granteeId: audience.requester,
        role: "admin",
      });
      const definition = await testApp.module
        .get(IotCalibrationDefinitionRepository)
        .findById(definitionId);
      assertSuccess(definition);
      definitionName = definition.value?.name ?? "";
    });

    const seedRunBy = async (requestedBy: string, status: "computed" | "running" = "computed") => {
      const created = await runRepository.create({
        definitionId,
        definitionVersionId,
        deviceId: audience.deviceId,
        requestedBy,
        inputSource: "bench_wizard",
        status: "running",
      });
      assertSuccess(created);
      if (status === "computed") {
        assertSuccess(
          await runRepository.saveResult(created.value.id, { status, blocks: PARTIAL }),
        );
      }
      return created.value.id;
    };

    it("tells the requester who approved it, and nobody else", async () => {
      const runId = await seedRunBy(audience.requester);

      assertSuccess(await useCase.execute(runId, audience.manager));

      expect(await calibrationNotifications(testApp, audience)).toEqual(
        heardBy(audience, ["requester"], (recipientId) => ({
          type: "calibration_run_approved",
          recipientId,
          actorId: audience.manager,
          resourceType: "device",
          resourceId: audience.deviceId,
          params: { deviceName: "Test device", definitionName },
        })),
      );
      expect(await calibrationDeliveries(testApp, audience)).toEqual(
        heardBy(audience, ["requester"], () => ({
          type: "calibration_run_approved",
          status: "pending",
        })),
      );
    });

    it("tells the requester once when the reviewer approves the run twice", async () => {
      const runId = await seedRunBy(audience.requester);

      assertSuccess(await useCase.execute(runId, audience.manager));
      const heardOnce = await calibrationNotifications(testApp, audience);
      assertSuccess(await useCase.execute(runId, audience.manager));

      expect(await calibrationNotifications(testApp, audience)).toEqual(heardOnce);
      expect(await calibrationDeliveries(testApp, audience)).toEqual(
        heardBy(audience, ["requester"], () => ({
          type: "calibration_run_approved",
          status: "pending",
        })),
      );
    });

    it("tells nobody when the reviewer approves a run they requested", async () => {
      assertSuccess(await useCase.execute(await seedRunBy(audience.manager), audience.manager));

      expect(await calibrationNotifications(testApp, audience)).toEqual(
        heardBy(audience, [], () => null),
      );
    });

    it("tells nobody when the approval is refused", async () => {
      const runId = await seedRunBy(audience.requester, "running");

      assertFailure(await useCase.execute(runId, audience.manager));

      expect(await calibrationNotifications(testApp, audience)).toEqual(
        heardBy(audience, [], () => null),
      );
    });

    it("still returns the calibration and logs when the notification fails", async () => {
      vi.spyOn(testApp.module.get(NotificationDispatchService), "dispatch").mockResolvedValue(
        failure(AppError.internal("Database unavailable")),
      );
      const error = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
      const runId = await seedRunBy(audience.requester);

      const result = await useCase.execute(runId, audience.manager);

      assertSuccess(result);
      expect(result.value.runId).toBe(runId);
      expect(result.value.supersededAt).toBeNull();
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: "approveCalibrationRun",
          runId,
          deviceId: audience.deviceId,
        }),
      );
    });
  });
});
