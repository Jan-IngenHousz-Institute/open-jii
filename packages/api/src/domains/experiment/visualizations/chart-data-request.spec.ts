import { describe, expect, it } from "vitest";

import { chartDataRequest, chartReadOf } from "./chart-data-request.ts";
import type {
  ExperimentChartDataConfig,
  ExperimentChartType,
} from "./experiment-visualizations.schema.ts";

const chart = (
  rest: Partial<ExperimentChartDataConfig> = {},
  chartType: ExperimentChartType = "line",
): { chartType: ExperimentChartType; dataConfig: ExperimentChartDataConfig } => ({
  chartType,
  dataConfig: {
    tableName: "readings",
    dataSources: [
      { tableName: "readings", role: "x", columnName: "time" },
      { tableName: "readings", role: "y", columnName: "phi2", errorColumn: "phi2_sd" },
      { tableName: "readings", role: "color", columnName: "treatment" },
      { tableName: "readings", role: "facet", columnName: "" },
    ],
    ...rest,
  },
});

describe("chartDataRequest", () => {
  it("reads the columns of a chart in the order of its x axis", () => {
    expect(chartDataRequest(chartReadOf(chart()))).toEqual({
      ...{ tableName: "readings", columns: "time,phi2,phi2_sd,treatment" },
      ...{ orderBy: "time", orderDirection: "ASC" },
    });
  });

  it("groups by the color column too, and orders by the time bucket", () => {
    const functions = [{ column: "phi2", function: "avg" as const }];
    const aggregation = { groupBy: [{ column: "time", timeBucket: "hour" as const }], functions };

    expect(chartDataRequest(chartReadOf(chart({ aggregation })))).toEqual({
      tableName: "readings",
      aggregation: { groupBy: [...aggregation.groupBy, { column: "treatment" }], functions },
      ...{ orderBy: "time_hour", orderDirection: "ASC" },
    });
  });

  it("asks for no order where the picture does not depend on it", () => {
    expect(chartDataRequest(chartReadOf(chart({}, "box-plot")))).toEqual({
      ...{ tableName: "readings", columns: "time,phi2,phi2_sd,treatment" },
    });
  });

  it("reads a correlation matrix as its pairs, whatever was saved with it", () => {
    const dataSources = ["phi2", "light", "spad"].map((columnName) => ({
      ...{ tableName: "readings", role: "y" as const, columnName },
    }));
    const aggregation = { groupBy: [{ column: "treatment" }] };
    const pair = (column: string, secondColumn: string, alias: string) => ({
      ...{ column, secondColumn, alias, function: "corr" },
    });

    expect(
      chartDataRequest(chartReadOf(chart({ dataSources, aggregation }, "correlation-matrix"))),
    ).toEqual({
      tableName: "readings",
      aggregation: {
        functions: [
          pair("phi2", "light", "corr__light__phi2"),
          pair("phi2", "spad", "corr__phi2__spad"),
          pair("light", "spad", "corr__light__spad"),
        ],
      },
    });
  });

  it("asks for nothing while the table, the join or every column is missing", () => {
    const incomplete = {
      tableName: "",
      matchColumn: "",
      primaryTimeColumn: "",
      secondaryTimeColumn: "",
    };
    const join = { ...incomplete, toleranceMinutes: 5 };
    const dataSources = [{ tableName: "readings", role: "y" as const, columnName: "" }];

    for (const missing of [{ tableName: "" }, { join }, { dataSources }]) {
      expect(chartDataRequest(chartReadOf(chart(missing)))).toBeNull();
    }
  });
});
