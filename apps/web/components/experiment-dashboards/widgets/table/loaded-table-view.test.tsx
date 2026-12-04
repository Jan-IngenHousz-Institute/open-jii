import {
  createExperimentDataTable,
  createExperimentTable,
  createFilterWidget,
} from "@/test/factories";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";
import type { ExperimentDataFilter } from "@repo/api/domains/experiment/data/experiment-data.schema";
import {
  DISTINCT_VALUES_MAX_LIMIT,
  zExperimentDataReadBody,
} from "@repo/api/domains/experiment/data/experiment-data.schema";

import { DashboardFiltersProvider } from "../../dashboard-filters-context";
import { LoadedTableView } from "./loaded-table-view";

/** The read a request carried in its body. */
const readOf = (call: SpyCall | undefined) => zExperimentDataReadBody.parse(call?.body);

function mountDataAndTables(opts: {
  tableName: string;
  totalPages?: number;
  rows?: Record<string, unknown>[];
}) {
  const rows = opts.rows ?? [{ id: "r1", value: 1 }];
  const spy = server.mount(contract.experiments.queryExperimentData, {
    body: [
      createExperimentDataTable({
        name: opts.tableName,
        page: 1,
        pageSize: 25,
        totalPages: opts.totalPages ?? 1,
        totalRows: rows.length,
        data: {
          columns: [{ name: "value", type_name: "DOUBLE", type_text: "DOUBLE" }],
          rows,
          totalRows: rows.length,
          truncated: false,
        },
      }),
    ],
  });
  server.mount(contract.experiments.getExperimentTables, {
    body: [createExperimentTable({ identifier: opts.tableName })],
  });
  return spy;
}

describe("LoadedTableView", () => {
  it("renders the fetched rows", async () => {
    mountDataAndTables({
      tableName: "raw_data",
      rows: [
        { id: "r1", value: 11 },
        { id: "r2", value: 22 },
      ],
    });
    render(<LoadedTableView tableName="raw_data" pageSize={25} experimentId="exp-1" />);
    await waitFor(() => expect(screen.getByText("11")).toBeInTheDocument());
    expect(screen.getByText("22")).toBeInTheDocument();
  });

  it("hides the pagination footer when there's a single page", async () => {
    mountDataAndTables({ tableName: "raw_data", totalPages: 1 });
    render(<LoadedTableView tableName="raw_data" pageSize={25} experimentId="exp-1" />);
    await waitFor(() => expect(screen.getByText("1")).toBeInTheDocument());
    expect(screen.queryByLabelText("Go to next page")).not.toBeInTheDocument();
  });

  it("shows pagination controls and re-fetches with the new page on Next", async () => {
    const spy = mountDataAndTables({ tableName: "raw_data", totalPages: 3 });
    const user = userEvent.setup();
    render(<LoadedTableView tableName="raw_data" pageSize={25} experimentId="exp-1" />);

    const next = await screen.findByLabelText("Go to next page");
    await user.click(next);
    await waitFor(() => {
      const last = spy.calls[spy.calls.length - 1];
      expect(readOf(last).page).toBe(2);
    });
  });

  it("resets to page 1 when the widget filters change", async () => {
    const spy = mountDataAndTables({ tableName: "raw_data", totalPages: 5 });
    const user = userEvent.setup();
    const { rerender } = render(
      <LoadedTableView tableName="raw_data" pageSize={25} experimentId="exp-1" />,
    );

    // Navigate off page 1.
    const next = await screen.findByLabelText("Go to next page");
    await user.click(next);
    await waitFor(() => {
      const last = spy.calls[spy.calls.length - 1];
      expect(readOf(last).page).toBe(2);
    });

    // Apply a filter: the new request still paginates (page=1), and the
    // filter rides along on the URL.
    rerender(
      <LoadedTableView
        tableName="raw_data"
        pageSize={25}
        experimentId="exp-1"
        widgetFilters={[{ column: "value", operator: "greater_than", value: 0 }]}
      />,
    );
    await waitFor(() => {
      const last = spy.calls[spy.calls.length - 1];
      expect(readOf(last).filters).toBeDefined();
      expect(readOf(last).page).toBe(1);
    });
  });

  it("shows the load-failed empty state when the data fetch errors", async () => {
    server.mount(contract.experiments.queryExperimentData, { status: 500 });
    server.mount(contract.experiments.getExperimentTables, {
      body: [createExperimentTable({ identifier: "raw_data" })],
    });
    render(<LoadedTableView tableName="raw_data" pageSize={25} experimentId="exp-1" />);
    await waitFor(() => expect(screen.getByText("widget.tableLoadFailed")).toBeInTheDocument());
  });

  it("requests ASC ordering on the clicked column", async () => {
    const spy = mountDataAndTables({ tableName: "raw_data" });
    const user = userEvent.setup();
    render(<LoadedTableView tableName="raw_data" pageSize={25} experimentId="exp-1" />);

    const header = await screen.findByRole("columnheader", { name: /value/i });
    await user.click(header);
    await waitFor(() => {
      const ordered = spy.calls.find((c) => readOf(c).orderBy === "value");
      expect(ordered).toBeDefined();
      expect(readOf(ordered).orderDirection).toBe("ASC");
    });
  });

  it("only requests the selected columns subset", async () => {
    const spy = mountDataAndTables({
      tableName: "raw_data",
      rows: [{ id: "r1", value: 7 }],
    });
    render(
      <LoadedTableView
        tableName="raw_data"
        pageSize={25}
        experimentId="exp-1"
        selectedColumns={["value"]}
      />,
    );
    await waitFor(() => expect(screen.getByText("7")).toBeInTheDocument());
    expect(screen.getByRole("columnheader", { name: /value/i })).toBeInTheDocument();
    expect(spy.calls.map((call) => readOf(call).columns)).toEqual(["value,id"]);
  });

  it("reads every column once the API rejects the selected ones, and keeps doing so", async () => {
    server.mount(contract.experiments.getExperimentTables, {
      body: [createExperimentTable({ identifier: "raw_data" })],
    });
    const spy = server.mount(contract.experiments.queryExperimentData, {
      status: 400,
      body: { message: "Unknown column" },
    });
    const { rerender } = render(
      <LoadedTableView
        tableName="raw_data"
        pageSize={25}
        experimentId="exp-1"
        selectedColumns={["gone"]}
      />,
    );
    await waitFor(() => expect(spy.calls).toHaveLength(2));

    rerender(
      <LoadedTableView
        tableName="raw_data"
        pageSize={50}
        experimentId="exp-1"
        selectedColumns={["gone"]}
      />,
    );
    await waitFor(() => expect(spy.calls).toHaveLength(3));
    expect(spy.calls.map((call) => readOf(call).columns)).toEqual([
      "gone,id",
      undefined,
      undefined,
    ]);
  });

  it("reads the selected columns again once the filters change after a rejected read", async () => {
    server.mount(contract.experiments.getExperimentTables, {
      body: [createExperimentTable({ identifier: "raw_data" })],
    });
    const rejected = server.mount(contract.experiments.queryExperimentData, {
      status: 400,
      body: { message: "The read compares a column with a value the store cannot read" },
    });
    const { rerender } = render(
      <LoadedTableView
        tableName="raw_data"
        pageSize={25}
        experimentId="exp-1"
        selectedColumns={["value"]}
        widgetFilters={[{ column: "macros", operator: "equals", value: "[" }]}
      />,
    );
    await waitFor(() => expect(rejected.calls).toHaveLength(2));

    const answered = mountDataAndTables({ tableName: "raw_data", rows: [{ id: "r1", value: 7 }] });
    rerender(
      <LoadedTableView
        tableName="raw_data"
        pageSize={25}
        experimentId="exp-1"
        selectedColumns={["value"]}
        widgetFilters={[{ column: "macros", operator: "equals", value: "[]" }]}
      />,
    );
    await waitFor(() => expect(screen.getByText("7")).toBeInTheDocument());

    expect(rejected.calls.map((call) => readOf(call).columns)).toEqual(["value,id", undefined]);
    expect(answered.calls.map((call) => readOf(call).columns)).toEqual(["value,id"]);
  });

  it("survives a re-render while data is still loading (no autoReset loop)", async () => {
    server.mount(contract.experiments.getExperimentTables, {
      body: [createExperimentTable({ identifier: "raw_data" })],
    });
    // Hold the data in a loading state briefly so the re-render lands while
    // `tableRows` is undefined — the window where an unstable `[]` data ref
    // used to send react-table's autoReset into an infinite microtask loop.
    server.mount(contract.experiments.queryExperimentData, {
      delay: 50,
      body: [
        createExperimentDataTable({
          name: "raw_data",
          page: 1,
          pageSize: 25,
          totalPages: 1,
          totalRows: 1,
          data: {
            columns: [{ name: "value", type_name: "DOUBLE", type_text: "DOUBLE" }],
            rows: [{ value: 9 }],
            totalRows: 1,
            truncated: false,
          },
        }),
      ],
    });

    const { rerender } = render(
      <LoadedTableView tableName="raw_data" pageSize={25} experimentId="exp-1" />,
    );
    rerender(<LoadedTableView tableName="raw_data" pageSize={25} experimentId="exp-1" />);

    // Reaching the loaded row (not timing out) is the regression assertion.
    await waitFor(() => expect(screen.getByText("9")).toBeInTheDocument());
  });

  it("says a filter was skipped when a filter widget on its table is invalid", async () => {
    mountDataAndTables({ tableName: "raw_data", rows: [{ id: "r1", value: 11 }] });
    const filter = createFilterWidget({
      config: {
        tableName: "raw_data",
        column: "value",
        operator: "between",
        defaultValue: [0, ""],
      },
    });

    render(
      <DashboardFiltersProvider widgets={[filter]}>
        <LoadedTableView tableName="raw_data" pageSize={25} experimentId="exp-1" />
      </DashboardFiltersProvider>,
    );
    await waitFor(() => expect(screen.getByText("11")).toBeInTheDocument());
    expect(screen.getByRole("status")).toHaveTextContent("widget.filtersSkipped");
  });

  it("sends a dashboard not-in filter when reading its table", async () => {
    const spy = mountDataAndTables({ tableName: "raw_data", rows: [{ id: "r1", value: 11 }] });
    const filter = createFilterWidget({
      config: {
        tableName: "raw_data",
        column: "value",
        operator: "not_in",
        defaultValue: [0, 20],
      },
    });

    render(
      <DashboardFiltersProvider widgets={[filter]}>
        <LoadedTableView tableName="raw_data" pageSize={25} experimentId="exp-1" />
      </DashboardFiltersProvider>,
    );
    await waitFor(() => expect(screen.getByText("11")).toBeInTheDocument());
    expect(readOf(spy.calls[0]).filters).toEqual([
      { column: "value", operator: "not_in", value: [0, 20] },
    ]);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  const tooLong: ExperimentDataFilter = {
    column: "device_id",
    operator: "in",
    value: Array.from({ length: DISTINCT_VALUES_MAX_LIMIT + 1 }, (_, index) => `SN-${index}`),
  };
  const answerRows = (rows: Record<string, unknown>[]) => [
    createExperimentDataTable({
      name: "raw_data",
      data: {
        columns: [{ name: "value", type_name: "DOUBLE", type_text: "DOUBLE" }],
        rows,
        totalRows: rows.length,
        truncated: false,
      },
    }),
  ];
  const notice = () => screen.getByText("widget.filtersSkipped");

  function renderWithTooLong() {
    server.mount(contract.experiments.getExperimentTables, {
      body: [createExperimentTable({ identifier: "raw_data" })],
    });
    return render(
      <LoadedTableView
        tableName="raw_data"
        pageSize={25}
        experimentId="exp-1"
        widgetFilters={[tooLong]}
      />,
    );
  }

  it("names a filter of its own it leaves out while loading", async () => {
    const held = server.mount(contract.experiments.queryExperimentData, { delay: "infinite" });

    const { container } = renderWithTooLong();

    await waitFor(() => expect(held.called).toBe(true));
    expect(container.querySelector(".animate-pulse")).toBeInTheDocument();
    expect(notice()).toBeInTheDocument();
  });

  it("names a filter of its own it leaves out once its read failed", async () => {
    server.mount(contract.experiments.queryExperimentData, { status: 400 });

    renderWithTooLong();

    expect(await screen.findByText("widget.tableLoadFailed")).toBeInTheDocument();
    expect(notice()).toBeInTheDocument();
  });

  it("names a filter of its own it leaves out once its read came back empty", async () => {
    server.mount(contract.experiments.queryExperimentData, { body: answerRows([]) });

    renderWithTooLong();

    expect(await screen.findByText("dataTable.noResults")).toBeInTheDocument();
    expect(notice()).toBeInTheDocument();
  });

  it("names a filter of its own it leaves out while showing rows", async () => {
    server.mount(contract.experiments.queryExperimentData, {
      body: answerRows([{ id: "r1", value: 11 }]),
    });

    renderWithTooLong();

    expect(await screen.findByText("11")).toBeInTheDocument();
    expect(notice()).toBeInTheDocument();
  });
});
