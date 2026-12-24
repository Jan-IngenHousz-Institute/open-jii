import { assertFailure, assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { IotCalibrationRunRepository } from "../../../core/repositories/iot-calibration-run.repository";
import { GetRunDeviceCalibrationUseCase } from "./get-run-device-calibration";

const EXCHANGES = { par: [{ command: "cal_par_slope,1.19", reply: "1.19" }] };

describe("GetRunDeviceCalibrationUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: GetRunDeviceCalibrationUseCase;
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
    useCase = testApp.module.get(GetRunDeviceCalibrationUseCase);
    runRepository = testApp.module.get(IotCalibrationRunRepository);
    userId = await testApp.createTestUser({ name: "Calibration Operator" });
    deviceId = (await testApp.createIotDevice({ createdBy: userId, deviceType: "minipar" })).id;
    definitionId = (
      await testApp.createCalibrationDefinition({ name: "PAR calibration", createdBy: userId })
    ).id;
    definitionVersionId = await testApp.releaseCalibrationDefinition(definitionId, userId);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const createRun = async () => {
    const run = await runRepository.create({
      definitionId,
      definitionVersionId,
      deviceId,
      requestedBy: userId,
      inputSource: "bench_wizard",
      status: "computed",
    });
    assertSuccess(run);
    return run.value.id;
  };

  const approve = async (blocks: Record<string, { coefficients: { spec: number } }>) => {
    const runId = await createRun();
    const approved = await runRepository.approve(runId, deviceId, blocks, userId);
    assertSuccess(approved);
    return approved.value;
  };

  it("returns what the run's approval applied, with each write and its replies", async () => {
    const applied = await approve({ par: { coefficients: { spec: 1.19 } } });
    assertSuccess(
      await runRepository.markWritten(applied.id, {
        writeId: crypto.randomUUID(),
        reportedBy: userId,
        writeResults: { par: { verified: true } },
        exchanges: EXCHANGES,
      }),
    );

    const result = await useCase.execute(applied.runId, userId);

    assertSuccess(result);
    expect(result.value).toMatchObject({
      id: applied.id,
      runId: applied.runId,
      supersededAt: null,
      writes: [{ reportedByName: "Calibration Operator", exchanges: EXCHANGES }],
    });
  });

  // A later approval replaces only the blocks it applies, so both stay in force in part.
  it("says of each block whether a later run's approval replaced it", async () => {
    const both = await approve({
      par: { coefficients: { spec: 1.19 } },
      led: { coefficients: { spec: 0.8 } },
    });
    const parOnly = await approve({ par: { coefficients: { spec: 1.21 } } });

    const earlier = await useCase.execute(both.runId, userId);
    const later = await useCase.execute(parOnly.runId, userId);

    assertSuccess(earlier);
    assertSuccess(later);
    expect(earlier.value).toMatchObject({
      supersededAt: null,
      blockSupersededAt: { par: parOnly.validFrom, led: null },
    });
    expect(later.value).toMatchObject({ supersededAt: null, blockSupersededAt: { par: null } });
  });

  it("returns null for a run that has not been approved", async () => {
    await approve({ par: { coefficients: { spec: 1.19 } } });

    const result = await useCase.execute(await createRun(), userId);

    assertSuccess(result);
    expect(result.value).toBeNull();
  });

  // The route carries a run id, not a device id, so no @CanAccess guard fires.
  it("refuses a caller without read access to the run's device", async () => {
    const applied = await approve({ par: { coefficients: { spec: 1.19 } } });
    const outsider = await testApp.createTestUser({ name: "Otto Outsider" });

    const result = await useCase.execute(applied.runId, outsider);

    assertFailure(result);
    expect(result.error.statusCode).toBe(403);
  });

  it("reports a missing run", async () => {
    const result = await useCase.execute(crypto.randomUUID(), userId);

    assertFailure(result);
    expect(result.error.statusCode).toBe(404);
  });
});
