import { readFileSync } from "fs";
import { z } from "zod";

import { WellKnownColumnTypes } from "@repo/api/domains/experiment/data/experiment-data.schema";

import { dataFixture } from "../../../../../test/data-fixtures";
import { MACRO_RESULTS_TABLE, MEASUREMENTS_TABLE, UPLOADS_TABLE } from "./store-tables";
import type { StoreTable } from "./store-tables";

const zViewColumns = z.array(z.object({ name: z.string(), type: z.string() }));

type ViewColumn = z.infer<typeof zViewColumns>[number];

// Each enriched view's columns as Spark resolves them, recorded and kept current by the data tests.
const VIEWS = z
  .strictObject({
    enriched_experiment_raw_data: zViewColumns,
    enriched_experiment_macro_data: zViewColumns,
    enriched_experiment_uploaded_data: zViewColumns,
  })
  .parse(JSON.parse(readFileSync(dataFixture("enriched_view_columns.json"), "utf-8")));

type View = keyof typeof VIEWS;

/**
 * The view's columns its store table reads no column for: a measurement's or macro result's client
 * id, which a page shows as the device, and its phone's annotations, which the store holds as the
 * annotations column itself. An uploaded row has neither.
 */
const HELD_ELSEWHERE: Record<View, string[]> = {
  enriched_experiment_raw_data: ["client_id", "payload_annotations"],
  enriched_experiment_macro_data: ["client_id", "payload_annotations"],
  enriched_experiment_uploaded_data: [],
};

/** The columns the view's store table must name, in the view's order and with its types. */
function namedByStore(view: View, columns: ViewColumn[] = VIEWS[view]): ViewColumn[] {
  return columns.filter(({ name }) => !HELD_ELSEWHERE[view].includes(name));
}

describe("StoreTables", () => {
  const tables: [View, StoreTable][] = [
    ["enriched_experiment_raw_data", MEASUREMENTS_TABLE],
    ["enriched_experiment_macro_data", MACRO_RESULTS_TABLE],
    ["enriched_experiment_uploaded_data", UPLOADS_TABLE],
  ];

  it.each(tables)("names every column %s shows, in its order and type", (view, table) => {
    expect(table.columns.map(({ name, type }) => ({ name, type }))).toEqual(namedByStore(view));
  });

  it("compares a client id or phone annotations an uploads view shows, which no uploads column holds", () => {
    const view = "enriched_experiment_uploaded_data";
    const shown = [
      ...VIEWS[view],
      { name: "client_id", type: "STRING" },
      { name: "payload_annotations", type: WellKnownColumnTypes.ANNOTATIONS },
    ];

    expect(namedByStore(view, shown)).toEqual(shown);
  });
});
