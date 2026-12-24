import type { AssistantChartPart } from "@repo/api/domains/assistant/assistant.schema";
import { zExperimentChartType } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

import { CHART_DESCRIPTION, chartFrom, chartProblem, holdsEveryRow } from "./chart";

type Chart = AssistantChartPart["chart"];
type Source = Chart["dataConfig"]["dataSources"][number];

const TABLE = "m10";
const experimentId = "0c1a5b1e-6f0b-4c55-9a0f-0d7f3f1f2a11";

const source = (role: Source["role"], columnName: string, rest: Partial<Source> = {}): Source => ({
  ...{ tableName: TABLE, role, columnName },
  ...rest,
});
const [treatment, phi2] = [source("x", "treatment"), source("y", "phi2")];
const mean = source("y", "phi2", { aggregate: "avg" });

const bar = (dataSources: Source[] = [treatment, mean], groupBy = ["treatment"]) => ({
  ...{ name: "Phi2", chartFamily: "basic", chartType: "bar" as Chart["chartType"] },
  dataConfig: {
    ...{ tableName: TABLE, dataSources },
    ...(groupBy.length > 0 && { aggregation: { groupBy: groupBy.map((column) => ({ column })) } }),
  },
});
const drawnAs = (chartType: Chart["chartType"], dataSources: Source[], groupBy: string[] = []) => ({
  ...bar(dataSources, groupBy),
  chartType,
});
const { dataConfig } = bar();

describe("chartFrom", () => {
  it("gives the chart as the editor would save it, with only the titles of its axes", () => {
    const config = {
      xAxisTitle: "Treatment",
      yAxisTitle: "Phi2",
      rows: [{ phi2: 9 }],
      color: "red",
    };

    expect(chartFrom({ experimentId, chart: { ...bar(), config } }).chart).toEqual({
      ...bar(),
      config: { xAxisTitle: "Treatment", yAxisTitle: "Phi2" },
      dataConfig: {
        ...dataConfig,
        aggregation: {
          groupBy: [{ column: "treatment" }],
          functions: [{ column: "phi2", function: "avg", alias: "phi2_avg_s1" }],
        },
      },
    });
  });

  it.each([
    ["a role the chart needs", bar([treatment]), 'requires role "y"'],
    ["a role it does not have", bar([treatment, mean, source("z", "light")]), 'accept role "z"'],
    [
      "an axis outside the groups",
      bar([treatment, mean], []),
      "do not hold treatment for the role x",
    ],
    ["values without an aggregate", bar([treatment, phi2]), "do not hold phi2 for the role y"],
    [
      "values that are a group too",
      bar([treatment, source("y", "treatment", { aggregate: "count" })]),
      "cannot take the count of treatment",
    ],
    [
      "an error column that the groups leave out",
      bar([treatment, { ...mean, errorColumn: "phi2_sd" }]),
      "do not hold the error column phi2_sd. Leave out errorColumn",
    ],
    [
      "a pie without sizes",
      drawnAs("pie", [source("labels", "treatment")], ["treatment"]),
      "needs a source with the role values",
    ],
    ["fewer axes than a radar has", drawnAs("radar", [phi2, source("y", "light")]), "at least 3"],
    [
      "a heatmap with one column on both axes",
      drawnAs("heatmap", [treatment, source("y", "treatment"), source("z", "phi2")]),
      'different columns with the roles "x" and "y"',
    ],
    [
      "a box plot of averages",
      drawnAs("box-plot", [treatment, mean], ["treatment"]),
      "draws raw rows",
    ],
    [
      "a running total without an axis",
      drawnAs("line", [source("y", "phi2", { aggregate: "cumsum" })]),
      "role x to run along",
    ],
    [
      "the number of a bin as a group",
      {
        ...bar(),
        dataConfig: {
          ...dataConfig,
          aggregation: {
            groupBy: [
              { column: "treatment", widthBucket: { origin: 0, width: 5, scale: "number" } },
            ],
          },
        },
      },
      'Unrecognized key: "widthBucket"',
    ],
    ["a chart type that is not there", { ...bar(), chartType: "gauge" }, "chart.chartType"],
    ["text that cannot be stored", { ...bar(), name: "Phi\u0000" }, "cannot be stored"],
    ["no table", { ...bar(), dataConfig: { ...dataConfig, tableName: "" } }, "tableName"],
    ["no column", bar([treatment, source("y", "")]), "dataSources[1].columnName"],
    [
      "a second table without its columns",
      {
        ...bar(),
        dataConfig: {
          ...dataConfig,
          join: {
            ...{ tableName: "weather", matchColumn: "", toleranceMinutes: 5 },
            ...{ primaryTimeColumn: "time", secondaryTimeColumn: "time" },
          },
        },
      },
      "join.matchColumn",
    ],
  ])("refuses %s", (_, chart, problem) => {
    expect(() => chartFrom({ experimentId, chart })).toThrow(problem);
  });
});

describe("chartProblem", () => {
  const found = (rows: Record<string, string | null>[], totalRows = rows.length) => ({
    ...{ name: TABLE, catalog_name: "", schema_name: "", page: 1, pageSize: 100, totalRows },
    totalPages: totalRows > rows.length ? 2 : 1,
    data: {
      columns: ["light", "phi2"].map((name) => ({ name, type_name: "", type_text: "DOUBLE" })),
      ...{ rows, totalRows: rows.length, truncated: false },
    },
  });
  const over = (chartType: Chart["chartType"], ...more: Source[]) =>
    chartFrom({ experimentId, chart: drawnAs(chartType, [source("x", "light"), phi2, ...more]) })
      .chart;
  const scatter = over("scatter");

  it("wants one row at least with a value on both axes", () => {
    const apart = [
      { light: "100", phi2: null },
      { light: null, phi2: "0.7" },
    ];

    expect(chartProblem(scatter, found(apart))).toContain("light, phi2 at the same time");
    expect(chartProblem(scatter, found([...apart, { light: "90", phi2: "0.6" }]))).toBeNull();
  });

  it("does not call a chart empty when there are more rows than these", () => {
    const rows = [{ light: "100", phi2: null }];

    expect(holdsEveryRow(found(rows))).toBe(true);
    expect(chartProblem(scatter, found(rows))).toContain("phi2 holds no value");
    expect(holdsEveryRow(found(rows, 2))).toBe(false);
    expect(chartProblem(scatter, found(rows, 2))).toBeNull();
  });

  it("refuses to draw a part of the rows, unless the panel draws the whole range", () => {
    const rows = [{ light: "100", phi2: "0.7" }];
    const [most, tooMany] = [found(rows, 100_000), found(rows, 100_001)];

    expect(chartProblem(scatter, most)).toBeNull();
    expect(chartProblem(scatter, tooMany)).toContain("would draw 100001 rows. It can draw 100000");
    expect(chartProblem(over("line"), tooMany)).toBeNull();
    expect(chartProblem(over("area"), tooMany)).toBeNull();
    const withDots = over("line", source("y", "light", { traceType: "scatter" }));
    expect(chartProblem(withDots, tooMany)).toContain("only a part");
    const byName = tooMany.data.columns.map((column) => ({ ...column, type_text: "STRING" }));
    const named = { ...tooMany, data: { ...tooMany.data, columns: byName } };
    expect(chartProblem(over("line"), named)).toContain("only a part");
  });
});

describe("CHART_DESCRIPTION", () => {
  it("names every chart that takes no aggregate", () => {
    const line =
      CHART_DESCRIPTION.split("\n").find((text) => text.includes("from every row")) ?? "";
    const named = zExperimentChartType.options.filter((type) =>
      new RegExp(`[ ,]${type}[,.]`).test(line),
    );

    expect(named).toEqual(
      expect.arrayContaining([
        ...["box-plot", "violin-plot", "histogram", "density-plot", "ridge-plot"],
        ...["histogram-2d", "density-plot-2d", "spc-control-chart"],
      ]),
    );
    expect(named).not.toContain("bar");
  });
});
