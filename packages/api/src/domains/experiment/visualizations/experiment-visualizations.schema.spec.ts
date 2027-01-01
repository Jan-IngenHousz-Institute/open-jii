import { describe, expect, it } from "vitest";

import {
  zCreateExperimentVisualizationBody,
  zExperimentChartDataConfig,
  zExperimentChartDataConfigForWrite,
  zExperimentChartFamily,
  zExperimentChartType,
  zExperimentDataSourceConfig,
  zExperimentRole,
  zExperimentSeriesAxis,
  zExperimentVisualization,
  zExperimentVisualizationPathParam,
  zListExperimentVisualizationsQuery,
  zUpdateExperimentVisualizationBody,
} from "./experiment-visualizations.schema.ts";

describe("enums", () => {
  it("zExperimentChartFamily accepts the four families", () => {
    ["basic", "scientific", "3d", "statistical"].forEach((f) =>
      expect(zExperimentChartFamily.parse(f)).toBe(f),
    );
    expect(zExperimentChartFamily.safeParse("fancy").success).toBe(false);
  });

  it("zExperimentChartType accepts a known type and rejects an unknown one", () => {
    expect(zExperimentChartType.parse("line")).toBe("line");
    expect(zExperimentChartType.parse("correlation-matrix")).toBe("correlation-matrix");
    expect(zExperimentChartType.safeParse("pie-3d").success).toBe(false);
  });

  it("zExperimentRole accepts encoding roles", () => {
    ["x", "y", "z", "color", "size", "facet", "groupBy"].forEach((r) =>
      expect(zExperimentRole.parse(r)).toBe(r),
    );
    expect(zExperimentRole.safeParse("depth").success).toBe(false);
  });
});

describe("zExperimentDataSourceConfig", () => {
  it("accepts a minimal source and defaults optional fields to undefined", () => {
    const parsed = zExperimentDataSourceConfig.parse({
      tableName: "raw_data",
      columnName: "temp",
      role: "y",
    });
    expect(parsed.traceType).toBeUndefined();
    expect(parsed.aggregate).toBeUndefined();
  });

  it("accepts per-series overrides", () => {
    const parsed = zExperimentDataSourceConfig.parse({
      tableName: "raw_data",
      columnName: "temp",
      role: "y",
      traceType: "bar",
      axis: "secondary",
      aggregate: "avg",
    });
    expect(parsed.traceType).toBe("bar");
    expect(parsed.axis).toBe("secondary");
  });

  it("rejects an invalid role", () => {
    expect(
      zExperimentDataSourceConfig.safeParse({ tableName: "t", columnName: "c", role: "nope" })
        .success,
    ).toBe(false);
  });
});

describe("zExperimentChartDataConfig", () => {
  const source = { tableName: "raw_data", columnName: "temp", role: "y" as const };

  it("requires at least one data source", () => {
    expect(
      zExperimentChartDataConfig.safeParse({ tableName: "raw_data", dataSources: [] }).success,
    ).toBe(false);
    expect(
      zExperimentChartDataConfig.safeParse({ tableName: "raw_data", dataSources: [source] })
        .success,
    ).toBe(true);
  });

  it("accepts optional filters and aggregation", () => {
    const parsed = zExperimentChartDataConfig.parse({
      tableName: "raw_data",
      dataSources: [source],
      filters: [{ column: "site", operator: "equals", value: "A" }],
      aggregation: { functions: [{ column: "temp", function: "avg" }] },
    });
    expect(parsed.filters).toHaveLength(1);
  });

  it.each([
    { column: "", operator: "equals", value: "A" },
    { column: "site", operator: "equals", value: "" },
    { column: "site", operator: "in", value: [] },
  ])("reads a chart saved with an unfinished filter but refuses to save one", (filter) => {
    const dataConfig = { tableName: "raw_data", dataSources: [source], filters: [filter] };

    expect(zExperimentChartDataConfig.safeParse(dataConfig).success).toBe(true);
    expect(zExperimentChartDataConfigForWrite.safeParse(dataConfig).success).toBe(false);
  });

  it("reads a chart saved with an ordered aggregate and no order column but refuses to save one", () => {
    const dataConfig = {
      tableName: "raw_data",
      dataSources: [{ ...source, aggregate: "previous" as const }],
    };

    expect(zExperimentChartDataConfig.safeParse(dataConfig).success).toBe(true);
    expect(zExperimentChartDataConfigForWrite.safeParse(dataConfig).success).toBe(false);
  });
});

describe("zExperimentVisualization + CRUD", () => {
  const dataConfig = {
    tableName: "raw_data",
    dataSources: [{ tableName: "raw_data", columnName: "temp", role: "y" as const }],
  };

  it("accepts a full visualization", () => {
    const viz = {
      id: "11111111-1111-1111-1111-111111111111",
      name: "Temp over time",
      description: null,
      experimentId: "22222222-2222-2222-2222-222222222222",
      chartFamily: "basic" as const,
      chartType: "line" as const,
      config: undefined,
      dataConfig,
      createdBy: "33333333-3333-3333-3333-333333333333",
      createdAt: "2024-01-01T00:00:00.000Z",
      updatedAt: "2024-01-01T00:00:00.000Z",
    };
    expect(zExperimentVisualization.parse(viz)).toMatchObject({ id: viz.id, chartType: "line" });
  });

  it("preserves a stored sloped reference line when reading an unsupported chart", () => {
    const config = { referenceLines: [{ axis: "sloped", slope: 1, intercept: 0 }] };
    const chart = zExperimentVisualization.parse({
      id: "11111111-1111-1111-1111-111111111111",
      name: "Readings",
      description: null,
      experimentId: "22222222-2222-2222-2222-222222222222",
      chartFamily: "scientific",
      chartType: "correlation-matrix",
      config,
      dataConfig,
      createdBy: "33333333-3333-3333-3333-333333333333",
      createdAt: "2024-01-01T00:00:00.000Z",
      updatedAt: "2024-01-01T00:00:00.000Z",
    });
    expect(chart.config).toEqual(config);
  });

  it("zCreateExperimentVisualizationBody requires a name", () => {
    expect(
      zCreateExperimentVisualizationBody.safeParse({
        name: "",
        chartFamily: "basic",
        chartType: "line",
        dataConfig,
      }).success,
    ).toBe(false);
  });

  it.each([zCreateExperimentVisualizationBody, zUpdateExperimentVisualizationBody])(
    "requires both sloped coefficients to be finite numbers on writes",
    (schema) => {
      const body = { name: "Readings", chartFamily: "basic", chartType: "line", dataConfig };
      const line = { axis: "sloped", slope: 0, intercept: 0 };
      const legacyLine = { axis: "y", value: 5 };
      expect(
        schema.parse({ ...body, config: { referenceLines: [legacyLine, line] } }).config,
      ).toEqual({ referenceLines: [legacyLine, line] });

      for (const coefficient of ["slope", "intercept"] as const) {
        for (const invalid of [undefined, "3", null, Infinity, NaN]) {
          const result = schema.safeParse({
            ...body,
            config: { referenceLines: [legacyLine, { ...line, [coefficient]: invalid }] },
          });
          expect(result.error?.issues).toMatchObject([
            { path: ["config", "referenceLines", 1, coefficient] },
          ]);
        }
      }
    },
  );

  it.each([zCreateExperimentVisualizationBody, zUpdateExperimentVisualizationBody])(
    "limits sloped reference lines to supported chart types on writes",
    (schema) => {
      const body = {
        name: "Readings",
        chartFamily: "scientific",
        chartType: "correlation-matrix",
        dataConfig,
      };
      const axisAlignedLines = [
        { axis: "x", value: 2 },
        { axis: "y", value: 5 },
      ];
      const referenceLines = [...axisAlignedLines, { axis: "sloped", slope: 1, intercept: 0 }];

      expect(schema.safeParse({ ...body, config: { referenceLines } }).error?.issues).toMatchObject(
        [{ path: ["config", "referenceLines", 2, "axis"] }],
      );
      expect(
        schema.parse({ ...body, config: { referenceLines: axisAlignedLines } }).config,
      ).toEqual({ referenceLines: axisAlignedLines });
      expect(
        schema.parse({
          ...body,
          chartFamily: "basic",
          chartType: "scatter",
          config: { referenceLines },
        }).config,
      ).toEqual({ referenceLines });
    },
  );

  it("zListExperimentVisualizationsQuery coerces and defaults paging", () => {
    const parsed = zListExperimentVisualizationsQuery.parse({});
    expect(parsed.limit).toBe(50);
    expect(parsed.offset).toBe(0);
  });

  it("zExperimentVisualizationPathParam validates both ids", () => {
    expect(() =>
      zExperimentVisualizationPathParam.parse({
        id: "11111111-1111-1111-1111-111111111111",
        visualizationId: "x",
      }),
    ).toThrow();
  });
});

describe("ordered aggregate chart saves", () => {
  const source = { tableName: "raw_data", columnName: "value", role: "y" };
  const body = { name: "Readings", chartFamily: "basic", chartType: "line" };
  const config = { tableName: "raw_data", dataSources: [source] };

  it.each(["previous", "change_from_previous", "row_number", "latest", "earliest"])(
    "puts the missing order error under the %s picker",
    (aggregate) => {
      const result = zCreateExperimentVisualizationBody.safeParse({
        ...body,
        dataConfig: { ...config, dataSources: [{ ...source, aggregate }] },
      });
      expect(result.success).toBe(false);
      if (!result.success)
        expect(result.error.issues[0]?.path).toEqual([
          "dataConfig",
          "dataSources",
          0,
          "orderColumn",
        ]);
      expect(
        zCreateExperimentVisualizationBody.safeParse({
          ...body,
          dataConfig: {
            ...config,
            dataSources: [{ ...source, aggregate, orderColumn: "timestamp" }],
          },
        }).success,
      ).toBe(true);
    },
  );

  it("validates per-source mixes even when materialized functions are missing", () => {
    const previous = { ...source, aggregate: "previous", orderColumn: "timestamp" };
    const dataConfig = { ...config, dataSources: [previous, { ...source, aggregate: "avg" }] };
    expect(zCreateExperimentVisualizationBody.safeParse({ ...body, dataConfig }).success).toBe(
      false,
    );
    expect(
      zExperimentChartDataConfigForWrite.safeParse({
        ...config,
        dataSources: [previous],
        aggregation: { groupBy: [{ column: "sensor" }] },
      }).success,
    ).toBe(false);
    expect(
      zExperimentChartDataConfigForWrite.safeParse({
        ...config,
        dataSources: [{ ...source, aggregate: "avg" }],
        aggregation: {
          functions: [{ column: "value", function: "previous", orderColumn: "timestamp" }],
        },
      }).success,
    ).toBe(false);
    expect(
      zExperimentChartDataConfigForWrite.safeParse({
        ...config,
        dataSources: [previous, { ...source, aggregate: "cumsum" }],
      }).success,
    ).toBe(true);
  });

  it("normalizes padded picker values and empty hidden Average settings", () => {
    expect(
      zExperimentChartDataConfig.parse({
        ...config,
        dataSources: [{ ...source, aggregate: "avg", partitionColumn: "", orderColumn: "" }],
      }).dataSources[0],
    ).toMatchObject({ partitionColumn: undefined, orderColumn: undefined });
    expect(
      zExperimentChartDataConfig.parse({
        ...config,
        dataSources: [
          {
            ...source,
            aggregate: "previous",
            partitionColumn: " sensor ",
            orderColumn: " timestamp ",
          },
        ],
      }).dataSources[0],
    ).toMatchObject({ partitionColumn: "sensor", orderColumn: "timestamp" });
    for (const orderColumn of ["", " "]) {
      const result = zCreateExperimentVisualizationBody.safeParse({
        ...body,
        dataConfig: { ...config, dataSources: [{ ...source, aggregate: "previous", orderColumn }] },
      });
      expect(result.success).toBe(false);
      if (!result.success)
        expect(
          result.error.issues.some(
            (issue) => issue.path.join(".") === "dataConfig.dataSources.0.orderColumn",
          ),
        ).toBe(true);
    }
  });

  it("rejects stale fields on other functions and partition overrides on latest", () => {
    for (const fields of [
      { aggregate: "avg", orderColumn: "timestamp" },
      { aggregate: "avg", partitionColumn: "sensor" },
      { aggregate: "latest", orderColumn: "timestamp", partitionColumn: "sensor" },
    ]) {
      expect(
        zExperimentChartDataConfigForWrite.safeParse({
          ...config,
          dataSources: [{ ...source, ...fields }],
        }).success,
      ).toBe(false);
    }
  });
});

describe("saved charts exceeding ad-hoc read limits", () => {
  it.each([
    { functions: Array.from({ length: 51 }, () => ({ column: "value", function: "avg" })) },
    {
      functions: Array.from({ length: 11 }, (_, i) => ({
        column: "value",
        function: "previous",
        orderColumn: `time_${i}`,
      })),
    },
  ])("still parses visualization output beyond a read cap", ({ functions }) => {
    const chart = {
      id: "11111111-1111-1111-1111-111111111111",
      name: "Existing chart",
      description: null,
      experimentId: "22222222-2222-2222-2222-222222222222",
      chartFamily: "basic",
      chartType: "line",
      createdBy: "33333333-3333-3333-3333-333333333333",
      createdAt: "2024-01-01T00:00:00.000Z",
      updatedAt: "2024-01-01T00:00:00.000Z",
      dataConfig: {
        tableName: "raw_data",
        dataSources: [{ tableName: "raw_data", columnName: "value", role: "y" }],
        aggregation: { functions },
      },
    };
    expect(zExperimentVisualization.safeParse(chart).success).toBe(true);
  });
});

describe("Y-axis persistence", () => {
  const legacy = {
    name: "Sensor readings",
    chartFamily: "basic",
    chartType: "line",
    config: { yAxisTitle: "Fluorescence", y2AxisTitle: "Temperature", y2AxisType: "log" },
    dataConfig: {
      tableName: "readings",
      dataSources: [
        { tableName: "readings", columnName: "fluorescence", role: "y" },
        { tableName: "readings", columnName: "temperature", role: "y", axis: "secondary" },
      ],
    },
  };

  it("round-trips legacy secondary-axis charts without changing their options", () => {
    expect(zCreateExperimentVisualizationBody.parse(legacy)).toEqual(legacy);
  });

  it.each(["primary", "secondary", "y3", "y4", "y5", "y6"])(
    "round-trips %s alongside the legacy axis",
    (axis) => {
      const input = {
        ...legacy,
        config: { ...legacy.config, y6AxisTitle: "Pressure", y6AxisType: "linear" },
        dataConfig: {
          ...legacy.dataConfig,
          dataSources: [
            ...legacy.dataConfig.dataSources,
            { tableName: "readings", columnName: "pressure", role: "y", axis },
          ],
        },
      };
      expect(zCreateExperimentVisualizationBody.parse(input)).toEqual(input);
    },
  );

  it("rejects unsupported axes", () => {
    expect(zExperimentSeriesAxis.safeParse("y7").success).toBe(false);
  });
});

describe("timed list save compatibility", () => {
  const legacy = { tableName: "t", dataSources: [{ tableName: "t", columnName: "v", role: "y" }] };
  it("leaves legacy configs unchanged", () => {
    expect(zExperimentChartDataConfig.parse(legacy)).toEqual(legacy);
  });
  it("round trips the optional list setting", () => {
    const config = { ...legacy, dataSources: [{ ...legacy.dataSources[0], timedList: true }] };
    expect(zExperimentChartDataConfig.parse(config)).toEqual(config);
  });
  it("rejects a timed series on a bar chart for both create and update", () => {
    const body = {
      name: "Readings",
      chartType: "bar",
      chartFamily: "basic",
      config: {},
      dataConfig: { ...legacy, dataSources: [{ ...legacy.dataSources[0], timedList: true }] },
    };
    for (const schema of [zCreateExperimentVisualizationBody, zUpdateExperimentVisualizationBody]) {
      const result = schema.safeParse(body);
      expect(result.error?.issues).toContainEqual(
        expect.objectContaining({
          path: ["dataConfig", "dataSources"],
          message: "Timed list series require a line or scatter chart.",
        }),
      );
    }
  });

  it("limits both writes to 20 distinct configured timed columns", () => {
    const timed = (index: number) => ({
      ...legacy.dataSources[0],
      columnName: `burst_${index}`,
      timedList: true,
    });
    const dataSources = Array.from({ length: 20 }, (_, i) => timed(i));
    const input = {
      name: "Readings",
      chartType: "line",
      chartFamily: "basic",
      config: {},
      dataConfig: { ...legacy, dataSources },
    };
    for (const schema of [zCreateExperimentVisualizationBody, zUpdateExperimentVisualizationBody]) {
      expect(schema.safeParse(input).success).toBe(true);
      const withExtra = (extra: object) => ({
        ...input,
        dataConfig: { ...legacy, dataSources: [...dataSources, extra] },
      });
      expect(schema.safeParse(withExtra(timed(0))).success).toBe(true);
      expect(schema.safeParse(withExtra(legacy.dataSources[0])).success).toBe(true);
      expect(schema.safeParse(withExtra({ ...timed(20), columnName: "" })).success).toBe(true);
      expect(schema.safeParse(withExtra(timed(20))).success).toBe(false);
    }
  });
  it("rejects grouped list points and non-Y lists", () => {
    const timed = { ...legacy.dataSources[0], timedList: true };
    expect(
      zExperimentChartDataConfigForWrite.safeParse({
        ...legacy,
        dataSources: [timed],
        aggregation: { functions: [{ column: "v", function: "avg" }] },
      }).success,
    ).toBe(false);
    expect(
      zExperimentChartDataConfigForWrite.safeParse({
        ...legacy,
        dataSources: [{ ...timed, role: "x" }],
      }).success,
    ).toBe(false);
  });
});
