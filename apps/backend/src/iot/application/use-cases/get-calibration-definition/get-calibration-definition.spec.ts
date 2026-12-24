import type { CaptureProcedure } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";

import { assertFailure, assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { IotCalibrationDefinitionRepository } from "../../../core/repositories/iot-calibration-definition.repository";
import { IotCalibrationRunRepository } from "../../../core/repositories/iot-calibration-run.repository";
import { GetCalibrationDefinitionUseCase } from "./get-calibration-definition";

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

const OUTPUT_SCHEMA = { blocks: { par: { spec: { type: "number" as const } } } };

describe("GetCalibrationDefinitionUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: GetCalibrationDefinitionUseCase;
  let runRepository: IotCalibrationRunRepository;
  let userId: string;
  let definitionId: string;
  let deviceId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Calibration Author" });
    useCase = testApp.module.get(GetCalibrationDefinitionUseCase);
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
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  // Detail is what the bench wizard interprets and the sandbox executes, so it
  // carries the procedure and script the list projection omits.
  it("returns the procedure, script, and output schema", async () => {
    const result = await useCase.execute(definitionId, userId);

    assertSuccess(result);
    expect(result.value.captureProcedure).toEqual(PROCEDURE);
    expect(result.value.outputSchema).toEqual(OUTPUT_SCHEMA);
    expect(result.value.script).toBe("submit({})");
  });

  // A draft's runs are test runs, which leave it editable; the confirmation counts them.
  it("counts a draft's test runs and keeps it a draft", async () => {
    const fresh = await useCase.execute(definitionId, userId);
    assertSuccess(fresh);
    expect(fresh.value).toMatchObject({
      isDraft: true,
      releasedAt: null,
      releasedBy: null,
      latestReleasedVersion: null,
      runCount: 0,
      testRunCount: 0,
    });

    const run = await runRepository.create({
      definitionId,
      definitionVersionId: null,
      deviceId,
      requestedBy: userId,
      inputSource: "bench_wizard",
      status: "computed",
    });
    assertSuccess(run);

    const afterRun = await useCase.execute(definitionId, userId);
    assertSuccess(afterRun);
    expect(afterRun.value).toMatchObject({ isDraft: true, runCount: 1, testRunCount: 1 });
  });

  // The counts say how much a lab uses the calibration, which is not a reader's to know.
  it("answers the run counts to a manager alone, and to a reader only whether there are any", async () => {
    const reader = await testApp.createTestUser({ name: "Reader" });
    const fresh = await useCase.execute(definitionId, reader);
    const run = await runRepository.create({
      definitionId,
      definitionVersionId: null,
      deviceId,
      requestedBy: userId,
      inputSource: "bench_wizard",
      status: "computed",
    });
    assertSuccess(run);

    const read = await useCase.execute(definitionId, reader);
    const managed = await useCase.execute(definitionId, userId);

    assertSuccess(fresh);
    expect(fresh.value.hasTestRuns).toBe(false);
    assertSuccess(read);
    expect(read.value).toMatchObject({ runCount: null, testRunCount: null, hasTestRuns: true });
    assertSuccess(managed);
    expect(managed.value).toMatchObject({ runCount: 1, testRunCount: 1, hasTestRuns: true });
  });

  // A release confirmation is about the open draft, so the runs of an earlier draft drop out.
  it("counts only the open draft's test runs once a new version is open", async () => {
    const testRun = () =>
      runRepository.create({
        definitionId,
        definitionVersionId: null,
        deviceId,
        requestedBy: userId,
        inputSource: "bench_wizard",
        status: "computed",
      });
    const definitions = testApp.module.get(IotCalibrationDefinitionRepository);

    assertSuccess(await testRun());
    await testApp.releaseCalibrationDefinition(definitionId, userId);
    assertSuccess(await definitions.openDraft(definitionId));
    const opened = await useCase.execute(definitionId, userId);

    assertSuccess(await testRun());
    const afterRun = await useCase.execute(definitionId, userId);

    assertSuccess(opened);
    expect(opened.value).toMatchObject({
      version: 2,
      isDraft: true,
      latestReleasedVersion: 1,
      runCount: 1,
      testRunCount: 0,
    });
    assertSuccess(afterRun);
    expect(afterRun.value).toMatchObject({ isDraft: true, runCount: 2, testRunCount: 1 });
  });

  it("says when the definition was released and by whom", async () => {
    const releaserId = await testApp.createTestUser({ name: "Bench Lead" });
    await testApp.releaseCalibrationDefinition(definitionId, releaserId);

    const result = await useCase.execute(definitionId, userId);

    assertSuccess(result);
    expect(result.value.isDraft).toBe(false);
    expect(result.value.releasedBy).toBe(releaserId);
    expect(result.value.releasedByName).toBe("Bench Lead");
    expect(result.value.releasedAt).toBeInstanceOf(Date);
    expect(result.value.latestReleasedVersion).toBe(1);
  });

  it("stays released when whoever released it has no profile", async () => {
    const releaserId = await testApp.createTestUser({ createProfile: false });
    await testApp.releaseCalibrationDefinition(definitionId, releaserId);

    const result = await useCase.execute(definitionId, userId);

    assertSuccess(result);
    expect(result.value.isDraft).toBe(false);
    expect(result.value.releasedBy).toBe(releaserId);
    expect(result.value.releasedByName).toBe("Unknown User");
  });

  it("reports a missing definition", async () => {
    const result = await useCase.execute(crypto.randomUUID(), userId);
    assertFailure(result);
    expect(result.error.statusCode).toBe(404);
  });
});
