import { createExperiment, createExperimentDataTable } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, waitFor } from "@/test/test-utils";
import * as nav from "next/navigation";
import { afterEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type {
  ExperimentDataColumn,
  ExperimentDataFilter,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import {
  DISTINCT_VALUES_MAX_LIMIT,
  zExperimentDataReadBody,
} from "@repo/api/domains/experiment/data/experiment-data.schema";

import { ExperimentDataTable } from "./experiment-data-table";

const columns: ExperimentDataColumn[] = [
  { name: "id", type_name: "BIGINT", type_text: "BIGINT" },
  { name: "answer", type_name: "STRING", type_text: "STRING" },
];

const longList: ExperimentDataFilter = {
  column: "answer",
  operator: "in",
  value: Array.from({ length: DISTINCT_VALUES_MAX_LIMIT + 1 }, (_, index) => `a${index}`),
};
const shortFilter: ExperimentDataFilter = { column: "id", operator: "greater_than", value: 1 };

describe("ExperimentDataTable filters restored from the URL", () => {
  afterEach(() => {
    vi.mocked(nav.useSearchParams).mockReset();
  });

  it("reads within the limits, names the filter it leaves out, and keeps the filter bar", async () => {
    const bookmarked = encodeURIComponent(JSON.stringify([longList, shortFilter]));
    vi.mocked(nav.useSearchParams).mockReturnValue(
      new nav.ReadonlyURLSearchParams(`f_raw_data=${bookmarked}`),
    );
    server.mount(contract.experiments.getExperiment, { body: createExperiment({ id: "exp-1" }) });
    const spy = server.mount(contract.experiments.queryExperimentData, {
      body: [
        createExperimentDataTable({
          name: "raw_data",
          data: { columns, rows: [{ id: "2", answer: "a1" }], totalRows: 1, truncated: false },
        }),
      ],
    });

    render(
      <ExperimentDataTable
        experimentId="exp-1"
        tableName="raw_data"
        pageSize={10}
        defaultSortColumn="id"
      />,
    );

    expect(await screen.findByText("widget.filtersSkipped")).toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: /dataFilters.addFilter/ }),
    ).toBeInTheDocument();
    expect(screen.getByText("widget.filtersSkipped")).toBeInTheDocument();
    await waitFor(() => expect(spy.called).toBe(true));
    for (const call of spy.calls) {
      const read = zExperimentDataReadBody.safeParse(call.body);
      expect(read.success).toBe(true);
      expect(read.data?.filters).toEqual([shortFilter]);
    }
  });

  const states: {
    state: string;
    answer: { delay?: "infinite"; status?: number; body: unknown };
    says: string[];
  }[] = [
    { state: "loading", answer: { delay: "infinite", body: [] }, says: [] },
    {
      state: "failed",
      answer: { status: 400, body: { message: "Bad request" } },
      says: ["experimentDataTable.error"],
    },
    { state: "without data", answer: { body: [] }, says: ["experimentDataTable.noData"] },
  ];

  it.each(states)("names the filter it leaves out while $state", async ({ answer, says }) => {
    const bookmarked = encodeURIComponent(JSON.stringify([longList, shortFilter]));
    vi.mocked(nav.useSearchParams).mockReturnValue(
      new nav.ReadonlyURLSearchParams(`f_raw_data=${bookmarked}`),
    );
    server.mount(contract.experiments.getExperiment, { body: createExperiment({ id: "exp-1" }) });
    server.mount(contract.experiments.queryExperimentData, answer);

    render(
      <ExperimentDataTable
        experimentId="exp-1"
        tableName="raw_data"
        pageSize={10}
        defaultSortColumn="id"
      />,
    );

    expect(await screen.findByText("widget.filtersSkipped")).toBeInTheDocument();
    for (const text of says) {
      expect(await screen.findByText(text)).toBeInTheDocument();
    }
  });
});
