import type { CalibrationBlocks } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { deviceCalibrations, eq, experimentDevices, iotDevices } from "@repo/database";

import { assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { IotCalibrationRunRepository } from "../../../core/repositories/iot-calibration-run.repository";
import { GetCalibrationDefinitionRunChartUseCase } from "../get-calibration-definition-run-chart/get-calibration-definition-run-chart";
import { ListCalibrationDefinitionRunsUseCase } from "./list-calibration-definition-runs";

const BLOCKS: CalibrationBlocks = {
  par: {
    status: "computed",
    coefficients: { slope: 0.96, intercept: -1.08 },
    fit: { points: 12 },
    quality: { passed: true, r2: 0.9998, nrmse: 0.004 },
  },
  gain: { status: "skipped", reason: "No reference connected" },
};

describe("ListCalibrationDefinitionRunsUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: ListCalibrationDefinitionRunsUseCase;
  let chartUseCase: GetCalibrationDefinitionRunChartUseCase;
  let runRepository: IotCalibrationRunRepository;
  let ownerId: string;
  let researcherId: string;
  let labId: string;
  let definitionId: string;
  let definitionVersionId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    useCase = testApp.module.get(ListCalibrationDefinitionRunsUseCase);
    chartUseCase = testApp.module.get(GetCalibrationDefinitionRunChartUseCase);
    runRepository = testApp.module.get(IotCalibrationRunRepository);

    ownerId = await testApp.createTestUser({ name: "Bench Operator" });
    researcherId = await testApp.createTestUser({ name: "Rita Researcher" });
    labId = await testApp.createOrganization();
    await testApp.addOrganizationMember(labId, ownerId, "owner");
    await testApp.addOrganizationMember(labId, researcherId);

    const definition = await testApp.createCalibrationDefinition({
      name: "MiniPAR PAR calibration",
      createdBy: ownerId,
    });
    definitionId = definition.id;
    definitionVersionId = await testApp.releaseCalibrationDefinition(definitionId, ownerId);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const createDevice = async (name: string, organizationId?: string) =>
    (
      await testApp.createIotDevice({
        createdBy: ownerId,
        deviceType: "minipar",
        name,
        organizationId,
      })
    ).id;

  const seedRun = async (
    deviceId: string,
    overrides: { definitionId?: string; definitionVersionId?: string | null } = {},
  ) => {
    const run = await runRepository.create({
      definitionId,
      definitionVersionId,
      deviceId,
      requestedBy: ownerId,
      inputSource: "external_bench",
      status: "computed",
      payload: { par_sweep: [{ par_raw: 148.2, par_ref: 176.4 }] },
      blocks: BLOCKS,
      instruments: [{ role: "lamp", connected: false }],
      ...overrides,
    });
    assertSuccess(run);
    return run.value.id;
  };

  const firstPage = { testRuns: false, page: 1, pageSize: 20 };

  /** The page's runs, once its total and the chart are seen to hold the same ones. */
  const listedIds = async (userId: string) => {
    const page = await useCase.execute(definitionId, userId, firstPage);
    const chart = await chartUseCase.execute(definitionId, userId, false);
    assertSuccess(page);
    assertSuccess(chart);

    const ids = page.value.items.map((run) => run.id);
    expect(page.value.totalCount).toBe(ids.length);
    expect(chart.value.runs.map((run) => run.id)).toEqual(ids);
    expect(chart.value.totalCount).toBe(ids.length);
    return ids;
  };

  it("lists the runs on the organization's devices and on a device shared with the caller", async () => {
    const labRun = await seedRun(await createDevice("MiniPAR 01", labId));
    const sharedDeviceId = await createDevice("MiniPAR 02");
    await testApp.addResourceGrant({
      resourceType: "device",
      resourceId: sharedDeviceId,
      granteeType: "user",
      granteeId: researcherId,
      role: "viewer",
    });
    const sharedRun = await seedRun(sharedDeviceId);

    expect(await listedIds(researcherId)).toEqual([sharedRun, labRun]);
  });

  it("leaves out a run on a device in another organization that is not shared with the caller", async () => {
    const runOnA = await seedRun(await createDevice("MiniPAR 01", labId));
    const otherLabId = await testApp.createOrganization();
    const hiddenDeviceId = await createDevice("MiniPAR 09", otherLabId);
    await seedRun(hiddenDeviceId);
    await seedRun(hiddenDeviceId, { definitionVersionId: null });

    expect(await listedIds(researcherId)).toEqual([runOnA]);

    const withTestRuns = await useCase.execute(definitionId, researcherId, {
      ...firstPage,
      testRuns: true,
    });
    assertSuccess(withTestRuns);
    expect(withTestRuns.value).toMatchObject({ totalCount: 1, testRunCount: 0 });
  });

  it("lists the runs on a device without an organization to whoever registered it", async () => {
    const deviceId = await createDevice("MiniPAR 05");
    await testApp.database
      .update(iotDevices)
      .set({ organizationId: null })
      .where(eq(iotDevices.id, deviceId));
    const runId = await seedRun(deviceId);

    expect(await listedIds(ownerId)).toEqual([runId]);
    expect(await listedIds(researcherId)).toEqual([]);
  });

  // The device is readable through the experiment, yet the Devices page does not list it.
  it("leaves out a device the caller reads only through an experiment it is bound to", async () => {
    const boundDeviceId = await createDevice("MiniPAR 03");
    const { experiment } = await testApp.createExperiment({
      name: "Drought trial",
      userId: ownerId,
    });
    await testApp.addResourceGrant({
      resourceType: "experiment",
      resourceId: experiment.id,
      granteeType: "user",
      granteeId: researcherId,
      role: "viewer",
    });
    await testApp.database
      .insert(experimentDevices)
      .values({ experimentId: experiment.id, deviceId: boundDeviceId, addedBy: ownerId });
    await seedRun(boundDeviceId);

    expect(await listedIds(researcherId)).toEqual([]);
  });

  it("lists only this calibration's runs, newest first", async () => {
    const deviceId = await createDevice("MiniPAR 01", labId);
    const other = await testApp.createCalibrationDefinition({
      name: "Another calibration",
      createdBy: ownerId,
    });
    const first = await seedRun(deviceId);
    const second = await seedRun(deviceId);
    await seedRun(deviceId, {
      definitionId: other.id,
      definitionVersionId: await testApp.releaseCalibrationDefinition(other.id, ownerId),
    });

    expect(await listedIds(researcherId)).toEqual([second, first]);
  });

  // The move itself is not on this branch; it changes the device's organization, as here.
  it("moves a device's runs with the device to its new organization", async () => {
    const deviceId = await createDevice("MiniPAR 01", labId);
    const runId = await seedRun(deviceId);
    const otherLabId = await testApp.createOrganization();
    const otherResearcherId = await testApp.createTestUser({ name: "Otto Other" });
    await testApp.addOrganizationMember(otherLabId, otherResearcherId);

    await testApp.database
      .update(iotDevices)
      .set({ organizationId: otherLabId })
      .where(eq(iotDevices.id, deviceId));

    expect(await listedIds(researcherId)).toEqual([]);
    expect(await listedIds(otherResearcherId)).toEqual([runId]);
  });

  it("gives each run its device, version, people, blocks, instruments and write state, without the readings", async () => {
    const deviceId = await createDevice("MiniPAR 01", labId);
    const runId = await seedRun(deviceId);
    const approved = await runRepository.approve(
      runId,
      deviceId,
      { par: { coefficients: { slope: 0.96, intercept: -1.08 } } },
      ownerId,
    );
    assertSuccess(approved);
    const writtenAt = new Date("2026-09-01T10:06:00.000Z");
    await testApp.database
      .update(deviceCalibrations)
      .set({ writtenToDeviceAt: writtenAt })
      .where(eq(deviceCalibrations.id, approved.value.id));

    const result = await useCase.execute(definitionId, researcherId, firstPage);

    assertSuccess(result);
    expect(result.value.items).toEqual([
      expect.objectContaining({
        id: runId,
        definitionVersion: 1,
        definitionVersionId,
        deviceId,
        deviceName: "MiniPAR 01",
        status: "approved",
        requestedByName: "Bench Operator",
        reviewedBy: ownerId,
        reviewedByName: "Bench Operator",
        blocks: {
          par: { status: "computed", coefficients: { slope: 0.96, intercept: -1.08 }, r2: 0.9998 },
          gain: { status: "skipped", coefficients: null, r2: null },
        },
        instruments: [{ role: "lamp", connected: false }],
        writtenToDeviceAt: writtenAt,
      }),
    ]);
    expect(result.value.items[0]).not.toHaveProperty("payload");
  });

  it("pages the runs newest first and counts them all", async () => {
    const deviceId = await createDevice("MiniPAR 01", labId);
    const [first, second, third] = [
      await seedRun(deviceId),
      await seedRun(deviceId),
      await seedRun(deviceId),
    ];

    const pageOf = async (page: number) => {
      const result = await useCase.execute(definitionId, researcherId, {
        testRuns: false,
        page,
        pageSize: 2,
      });
      assertSuccess(result);
      return { ids: result.value.items.map((run) => run.id), total: result.value.totalCount };
    };

    expect(await pageOf(1)).toEqual({ ids: [third, second], total: 3 });
    expect(await pageOf(2)).toEqual({ ids: [first], total: 3 });
    expect(await pageOf(3)).toEqual({ ids: [], total: 3 });
  });

  it("leaves test runs out unless asked, and says how many there are either way", async () => {
    const deviceId = await createDevice("MiniPAR 01", labId);
    const testRun = await seedRun(deviceId, { definitionVersionId: null });
    const run = await seedRun(deviceId);

    expect(await listedIds(researcherId)).toEqual([run]);

    const without = await useCase.execute(definitionId, researcherId, firstPage);
    const including = await useCase.execute(definitionId, researcherId, {
      ...firstPage,
      testRuns: true,
    });
    assertSuccess(without);
    assertSuccess(including);
    expect(without.value.testRunCount).toBe(1);
    expect(including.value).toMatchObject({
      items: [{ id: run }, { id: testRun }],
      totalCount: 2,
      testRunCount: 1,
    });
  });

  it("marks a test run by its missing version and leaves an unapproved run unwritten", async () => {
    await seedRun(await createDevice("MiniPAR 01", labId), { definitionVersionId: null });

    const result = await useCase.execute(definitionId, researcherId, {
      ...firstPage,
      testRuns: true,
    });

    assertSuccess(result);
    expect(result.value.items[0]).toMatchObject({
      definitionVersion: null,
      definitionVersionId: null,
      reviewedByName: null,
      writtenToDeviceAt: null,
    });
  });

  it("returns an empty list to a caller whose Devices page lists no device", async () => {
    await seedRun(await createDevice("MiniPAR 01", labId));
    const outsiderId = await testApp.createTestUser({ name: "Otto Outsider" });

    expect(await listedIds(outsiderId)).toEqual([]);
  });
});
