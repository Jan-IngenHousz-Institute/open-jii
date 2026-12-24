import { Logger } from "@nestjs/common";

import type { CaptureProcedure } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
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

    const active = await runRepository.findActiveByDevice(deviceId);
    assertSuccess(active);
    expect(active.value?.id).toBe(second.value.id);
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

    const calibrations = await runRepository.listCalibrationsByDevice(deviceId);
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
      const calibrations = await runRepository.listCalibrationsByDevice(deviceId);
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
      const calibrations = await runRepository.listCalibrationsByDevice(deviceId);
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
      const active = await runRepository.findActiveByDevice(deviceId);
      assertSuccess(active);
      expect(active.value?.id).toBe(later.value.id);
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
      const active = await runRepository.findActiveByDevice(deviceId);
      assertSuccess(active);
      expect(active.value).toBeNull();
    });
  });

  it("refuses a run that is not computed", async () => {
    const result = await useCase.execute(await seedRun(PARTIAL, "running"), userId);
    assertFailure(result);
    expect(result.error.message).toContain("Only a computed run can be approved");
  });

  // A test run tried a draft that may still change, so nothing may rely on what it fitted.
  it("refuses a test run with its reason code and the calibration's name", async () => {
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
    const definition = await testApp.module
      .get(IotCalibrationDefinitionRepository)
      .findById(definitionId);
    assertSuccess(definition);

    const result = await useCase.execute(created.value.id, userId);

    assertFailure(result);
    expect(result.error.code).toBe("TEST_RUN_NOT_APPROVABLE");
    expect(result.error.statusCode).toBe(400);
    expect(result.error.details).toEqual({ definitionName: definition.value?.name });
    const active = await runRepository.findActiveByDevice(deviceId);
    assertSuccess(active);
    expect(active.value).toBeNull();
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
    expect(result.error.message).toContain("above the allowed maximum");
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
