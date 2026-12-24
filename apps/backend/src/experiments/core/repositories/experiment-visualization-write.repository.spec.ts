import { fromPartial } from "@total-typescript/shoehorn";

import { zUpdateExperimentVisualizationBody } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import type { DatabaseInstance, Transaction } from "@repo/database";

import { assertFailure, assertSuccess } from "../../../common/utils/fp-utils";
import { ExperimentVisualizationRepository } from "./experiment-visualization.repository";

const dataConfig = {
  tableName: "readings",
  dataSources: [{ tableName: "readings", columnName: "value", role: "y" as const }],
};

function lockedLineChart(referenceLines: Record<string, unknown>[]) {
  const chart = {
    id: crypto.randomUUID(),
    revision: "1",
    experimentId: crypto.randomUUID(),
    name: "Readings",
    description: "Chart notes",
    chartFamily: "basic" as const,
    chartType: "line" as const,
    config: { xAxisTitle: "Time", referenceLines },
    dataConfig,
    createdBy: crypto.randomUUID(),
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const selectQuery = {
    from: vi.fn().mockReturnThis(),
    leftJoin: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    for: vi.fn().mockResolvedValue([{ experiment_visualizations: chart }]),
  };
  const set = vi.fn().mockReturnValue({
    where: vi.fn().mockReturnValue({
      returning: vi.fn().mockResolvedValue([{ updatedAt: new Date() }]),
    }),
  });
  const update = vi.fn().mockReturnValue({ set });
  const tx = fromPartial<Transaction>({
    select: vi.fn().mockReturnValue(selectQuery),
    update,
  });
  const database = fromPartial<DatabaseInstance>({
    transaction: vi
      .fn()
      .mockImplementation((run: (transaction: Transaction) => unknown) => run(tx)),
  });
  return { chart, update, set, repository: new ExperimentVisualizationRepository(database) };
}

describe("ExperimentVisualizationRepository chart-type writes", () => {
  const updateWithoutConfig = zUpdateExperimentVisualizationBody.parse({
    name: "Correlations",
    chartFamily: "scientific",
    chartType: "correlation-matrix",
    dataConfig,
  });

  it("rejects a type switch that would leave a stored sloped line on an unsupported chart", async () => {
    const { chart, update, repository } = lockedLineChart([
      { axis: "sloped", slope: 1, intercept: 0 },
    ]);

    const result = await repository.update(chart.experimentId, chart.id, updateWithoutConfig);

    assertFailure(result);
    expect(result.error).toMatchObject({
      code: "VALIDATION_ERROR",
      statusCode: 400,
      message: "This chart type does not support sloped reference lines.",
    });
    expect(update).not.toHaveBeenCalled();
  });

  it("keeps omitted settings when the stored reference lines are compatible with the new type", async () => {
    const { chart, set, repository } = lockedLineChart([
      { axis: "x", value: 2 },
      { axis: "y", value: 5 },
    ]);

    const result = await repository.update(chart.experimentId, chart.id, updateWithoutConfig);

    assertSuccess(result);
    expect(set).toHaveBeenCalledExactlyOnceWith(updateWithoutConfig);
    expect(result.value).toMatchObject([
      { chartType: "correlation-matrix", config: chart.config, description: chart.description },
    ]);
  });
});
