import { fromPartial } from "@total-typescript/shoehorn";

import { ExperimentWarehouseReadsService } from "../../../../../../experiments/application/services/experiment-warehouse-reads.service";
import type { NumberAnswersService } from "../../../../../../experiments/application/services/number-answers.service";
import type { DatabricksPort } from "../../../../../../experiments/core/ports/databricks.port";
import { dataFixture } from "../../../../../../test/data-fixtures";
import { assertSuccess } from "../../../../../utils/fp-utils";
import { QueryBuilderService } from "../query-builder.service";
import type { QueryParams } from "../query-builder.types";
import { deviceDisplaySource } from "./device-label";

// Spark executes this fixture, so its regressions exercise the backend's exact SQL.
it("keeps the Spark device-display fixture in sync with generated queries", async () => {
  const service = new QueryBuilderService();
  const table = deviceDisplaySource("display_measurements", service.query(), [
    "id",
    "experiment_id",
    "client_id",
    "device_id",
    "device_name",
    "device",
    "signal",
    "payload",
  ]);
  const query = (options: Omit<QueryParams, "table">) => {
    const result = service.buildQuery({
      table,
      whereConditions: [["experiment_id", "e1"]],
      ...options,
    });
    assertSuccess(result);
    return result.value;
  };
  const projected = query({ columns: ["id", "device"], ordering: { column: "id" } });
  const extremes = (ids?: number[]) =>
    query({
      filters: ids === undefined ? undefined : [{ column: "id", operator: "in", value: ids }],
      aggregation: {
        functions: [
          { column: "device", function: "min", alias: "least" },
          { column: "device", function: "max", alias: "greatest" },
        ],
      },
    });
  const serials = query({ columns: ["device.serial_number"] });
  const queries = {
    projected,
    legacyView: (() => {
      const result = service.buildQuery({
        table: deviceDisplaySource("legacy_measurements", service.query()),
        columns: ["id", "device"],
        ordering: { column: "id" },
      });
      assertSuccess(result);
      return result.value;
    })(),
    staleColumns: (() => {
      const result = service.buildQuery({
        table: deviceDisplaySource("display_measurements", service.query(), [
          "id",
          "experiment_id",
          "device_id",
          "device_name",
          "device",
          "signal",
          "payload",
        ]),
      });
      assertSuccess(result);
      return result.value;
    })(),
    all: query({}),
    filtered: query({
      columns: ["id", "device"],
      filters: [{ column: "device.serial_number", operator: "equals", value: "Ambit (d2)" }],
    }),
    sorted: query({ columns: ["id", "device"], ordering: { column: "device.serial_number" } }),
    sortedWhole: query({ columns: ["id", "device"], ordering: { column: "device" } }),
    sortedWholeDescending: query({
      columns: ["id", "device"],
      ordering: { column: "device", direction: "DESC" },
    }),
    grouped: query({
      aggregation: {
        groupBy: [{ column: "device" }],
        functions: [{ column: "id", function: "count", alias: "rows" }],
      },
    }),
    extremes: extremes(),
    extremesOfRegistered: extremes([1, 9, 11]),
    extremesOfUnregistered: extremes([2, 3, 5, 10]),
    extremesOfNoRows: extremes([100]),
    distinct: new ExperimentWarehouseReadsService(
      fromPartial<DatabricksPort>({}),
      fromPartial<NumberAnswersService>({}),
    ).deviceLabelsQuery({ sql: serials, columns: [], distinct: false }, 1001, 0).sql,
    hiddenClient: query({
      exceptColumns: ["client_id"],
      variants: [{ columnName: "payload", schema: "OBJECT<client_id: STRING>", suffix: "output" }],
      reservedColumns: ["id", "experiment_id", "device_id", "device_name", "device", "signal"],
    }),
    variant: query({
      columns: ["device", "device_output"],
      variants: [{ columnName: "payload", schema: "OBJECT<device: STRING>", suffix: "output" }],
      reservedColumns: [
        "id",
        "experiment_id",
        "client_id",
        "device_id",
        "device_name",
        "device",
        "signal",
      ],
    }),
  };
  await expect(JSON.stringify(queries, null, 2) + "\n").toMatchFileSnapshot(
    dataFixture("device-display-queries.json"),
  );
});
