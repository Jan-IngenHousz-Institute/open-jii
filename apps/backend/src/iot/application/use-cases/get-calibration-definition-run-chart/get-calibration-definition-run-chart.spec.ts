import { MAX_CHART_RUNS } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { CalibrationBlocks } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { calibrationRuns } from "@repo/database";

import { assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { GetCalibrationDefinitionRunChartUseCase } from "./get-calibration-definition-run-chart";

const BLOCKS: CalibrationBlocks = {
  par: {
    status: "computed",
    coefficients: { slope: 0.96, channels: [1.1, 1.2] },
    fit: { points: 12 },
    quality: { passed: true, r2: 0.9998 },
  },
  gain: { status: "skipped", reason: "No reference connected" },
};

describe("GetCalibrationDefinitionRunChartUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: GetCalibrationDefinitionRunChartUseCase;
  let userId: string;
  let deviceId: string;
  let definitionId: string;
  let definitionVersionId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    useCase = testApp.module.get(GetCalibrationDefinitionRunChartUseCase);
    userId = await testApp.createTestUser({ name: "Bench Operator" });
    deviceId = (
      await testApp.createIotDevice({
        createdBy: userId,
        deviceType: "minipar",
        name: "MiniPAR 01",
      })
    ).id;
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

  const runAt = (
    createdAt: Date,
    overrides: { definitionVersionId?: null; blocks?: null; deviceId?: string } = {},
  ) => ({
    definitionId,
    definitionVersionId,
    deviceId,
    requestedBy: userId,
    inputSource: "external_bench" as const,
    status: "computed" as const,
    blocks: BLOCKS,
    createdAt,
    ...overrides,
  });

  it("gives each run its device, time and single numbers, and nothing the chart does not draw", async () => {
    const createdAt = new Date("2026-12-01T10:00:00Z");
    const [run] = await testApp.database
      .insert(calibrationRuns)
      .values(runAt(createdAt))
      .returning({ id: calibrationRuns.id });

    const chart = await useCase.execute(definitionId, userId, false);

    assertSuccess(chart);
    expect(chart.value).toEqual({
      runs: [
        {
          id: run.id,
          deviceId,
          deviceName: "MiniPAR 01",
          createdAt,
          blocks: { par: { slope: 0.96 }, gain: {} },
        },
      ],
      totalCount: 1,
    });
  });

  it("leaves another person's device in another organization out of the points and the count", async () => {
    const otherUserId = await testApp.createTestUser({ name: "Otto Other" });
    const otherLabId = await testApp.createOrganization();
    await testApp.addOrganizationMember(otherLabId, otherUserId, "owner");
    const hidden = await testApp.createIotDevice({
      createdBy: otherUserId,
      deviceType: "minipar",
      name: "MiniPAR 09",
      organizationId: otherLabId,
    });
    await testApp.database
      .insert(calibrationRuns)
      .values([
        runAt(new Date("2026-12-01T10:00:00Z")),
        runAt(new Date("2026-12-02T10:00:00Z"), { deviceId: hidden.id }),
      ]);

    const chart = await useCase.execute(definitionId, userId, false);
    const othersChart = await useCase.execute(definitionId, otherUserId, false);

    assertSuccess(chart);
    assertSuccess(othersChart);
    expect(chart.value).toMatchObject({ runs: [{ deviceId }], totalCount: 1 });
    expect(othersChart.value).toMatchObject({ runs: [{ deviceId: hidden.id }], totalCount: 1 });
  });

  it("stops at the newest runs the chart draws and still counts them all", async () => {
    const firstDay = Date.UTC(2026, 0, 1);
    const minute = 60_000;
    await testApp.database
      .insert(calibrationRuns)
      .values(
        Array.from({ length: MAX_CHART_RUNS + 2 }, (_, index) =>
          runAt(new Date(firstDay + index * minute)),
        ),
      );

    const chart = await useCase.execute(definitionId, userId, false);

    assertSuccess(chart);
    expect(chart.value.runs).toHaveLength(MAX_CHART_RUNS);
    expect(chart.value.totalCount).toBe(MAX_CHART_RUNS + 2);
    expect(chart.value.runs[0].createdAt).toEqual(
      new Date(firstDay + (MAX_CHART_RUNS + 1) * minute),
    );
    expect(chart.value.runs.at(-1)?.createdAt).toEqual(new Date(firstDay + 2 * minute));
  });

  it("draws test runs only when asked, and a run without results as a run without values", async () => {
    await testApp.database
      .insert(calibrationRuns)
      .values([
        runAt(new Date("2026-12-01T10:00:00Z"), { blocks: null }),
        runAt(new Date("2026-12-02T10:00:00Z"), { definitionVersionId: null }),
      ]);

    const without = await useCase.execute(definitionId, userId, false);
    const including = await useCase.execute(definitionId, userId, true);

    assertSuccess(without);
    assertSuccess(including);
    expect(without.value).toMatchObject({ runs: [{ blocks: {} }], totalCount: 1 });
    expect(including.value.runs).toHaveLength(2);
    expect(including.value.totalCount).toBe(2);
  });
});
