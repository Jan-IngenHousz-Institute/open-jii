import { render, screen } from "@/test/test-utils";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { ExperimentDataColumn } from "@repo/api/domains/experiment/data/experiment-data.schema";

import { DataTable } from "./data-table";
import type { DataRow } from "./data-table-columns";

vi.mock("@/components/charts/line-chart", () => ({
  LineChart: vi.fn(() => <div data-testid="line-chart" />),
}));

const COLUMNS: ExperimentDataColumn[] = [
  { name: "measured_at", type_name: "TIMESTAMP", type_text: "TIMESTAMP" },
  { name: "phi2", type_name: "DOUBLE", type_text: "DOUBLE" },
  { name: "notes", type_name: "STRING", type_text: "STRING" },
  { name: "envelope", type_name: "VARIANT", type_text: "VARIANT" },
];

const ROWS: DataRow[] = [
  {
    id: "row-1",
    measured_at: "2026-08-14T09:30:00.000Z",
    phi2: 0.71,
    notes: "field run",
    envelope: JSON.stringify({ gain: 3 }),
  },
  {
    id: "row-2",
    measured_at: "2026-08-14T10:30:00.000Z",
    phi2: 0.68,
    notes: "field run",
    envelope: JSON.stringify({ gain: 4 }),
  },
];

describe("DataTable", () => {
  it("renders a column per field and a row per record", () => {
    render(<DataTable columns={COLUMNS} rows={ROWS} />);

    expect(screen.getByText("phi2")).toBeInTheDocument();
    expect(screen.getByText("notes")).toBeInTheDocument();
    expect(screen.getByText("0.71")).toBeInTheDocument();
    expect(screen.getAllByText("field run")).toHaveLength(2);
  });

  it("renders each value the way its type asks for", () => {
    render(<DataTable columns={COLUMNS} rows={ROWS} />);

    // Timestamps lose their ISO punctuation, numbers are right-aligned, and a
    // variant collapses behind a control rather than spilling its JSON.
    expect(screen.getByText("2026-08-14 09:30:00")).toBeInTheDocument();
    expect(screen.getByText("0.68").className).toContain("text-right");
  });

  it("keeps the rows it has, marked busy, while the next page loads", () => {
    render(<DataTable columns={COLUMNS} rows={ROWS} isRefreshing />);

    const body = screen.getAllByRole("rowgroup")[1];
    expect(body).toHaveAttribute("aria-busy", "true");
    expect(screen.getAllByRole("row")).toHaveLength(ROWS.length + 1);
  });

  it("says so plainly when there are no rows", () => {
    render(<DataTable columns={COLUMNS} rows={[]} />);

    expect(screen.getByText("dataTable.noResults")).toBeInTheDocument();
  });

  it("leaves paging out entirely when the caller does not page", () => {
    render(<DataTable columns={COLUMNS} rows={ROWS} />);

    expect(screen.queryByTitle("dataTable.next")).not.toBeInTheDocument();
  });

  it("pages with arrows on a focused tab but leaves them to a text input", async () => {
    const user = userEvent.setup();
    render(
      <>
        <div role="tablist">
          <button role="tab" aria-selected="true">
            Results
          </button>
        </div>
        <input aria-label="Search" />
        <DataTable columns={COLUMNS} rows={ROWS} pagination={{ mode: "client", pageSize: 1 }} />
      </>,
    );

    const tab = screen.getByRole("tab");
    const input = screen.getByRole("textbox");
    await user.click(input);
    await user.keyboard("{ArrowRight}");
    expect(screen.getByText("0.71")).toBeInTheDocument();

    await user.click(tab);
    await user.keyboard("{ArrowRight}");
    expect(screen.getByText("0.68")).toBeInTheDocument();

    await user.click(input);
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByText("0.68")).toBeInTheDocument();

    await user.click(tab);
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByText("0.71")).toBeInTheDocument();
  });

  it("hands page changes back to the caller", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();

    render(
      <DataTable
        columns={COLUMNS}
        rows={ROWS}
        pagination={{
          mode: "server",
          state: { pageIndex: 0, pageSize: 10 },
          onChange,
          totalRows: 50,
          totalPages: 5,
        }}
      />,
    );

    expect(screen.getByText(/dataTable.totalRows.*50/)).toBeInTheDocument();
    await user.click(screen.getByTitle("dataTable.next"));

    expect(onChange).toHaveBeenCalled();
  });

  it.each([
    { totalRows: 999, expected: "999" },
    { totalRows: 1000, expected: "1,000" },
    { totalRows: 12345, expected: "12,345" },
    { totalRows: 1000000, expected: "1,000,000" },
  ])("formats a total row count of $totalRows as $expected", ({ totalRows, expected }) => {
    render(
      <DataTable
        columns={COLUMNS}
        rows={ROWS}
        pagination={{
          mode: "server",
          state: { pageIndex: 0, pageSize: 1000 },
          onChange: vi.fn(),
          totalRows,
          totalPages: Math.ceil(totalRows / 1000),
        }}
      />,
    );

    expect(screen.getByText(new RegExp(`dataTable.totalRows.*${expected}`))).toBeInTheDocument();
  });

  it("pages rows it already holds, at the size the caller asks for", async () => {
    const user = userEvent.setup();
    const many: DataRow[] = Array.from({ length: 7 }, (_, index) => ({
      id: `row-${String(index)}`,
      measured_at: "2026-08-14T09:30:00.000Z",
      phi2: index / 100,
      notes: `reading ${String(index)}`,
      envelope: "{}",
    }));

    render(
      <DataTable
        columns={COLUMNS}
        rows={many}
        pagination={{ mode: "client", pageSize: 5, pageSizeOptions: [5, 25, 50] }}
      />,
    );

    expect(screen.getByText("reading 4")).toBeInTheDocument();
    expect(screen.queryByText("reading 5")).not.toBeInTheDocument();
    expect(screen.getByText(/dataTable.totalRows.*7/)).toBeInTheDocument();

    await user.click(screen.getByTitle("dataTable.next"));

    expect(screen.getByText("reading 5")).toBeInTheDocument();
    expect(screen.queryByText("reading 4")).not.toBeInTheDocument();
  });

  it("shows selection checkboxes only for a caller that owns a selection", () => {
    const { rerender } = render(<DataTable columns={COLUMNS} rows={ROWS} />);
    expect(screen.queryByLabelText("Select all")).not.toBeInTheDocument();

    rerender(
      <DataTable
        columns={COLUMNS}
        rows={ROWS}
        selection={{ state: { "row-1": true }, onChange: vi.fn() }}
      />,
    );

    expect(screen.getByLabelText("Select all")).toBeInTheDocument();
    expect(screen.getAllByLabelText("Select row")).toHaveLength(2);
  });

  it("renders both copies of a capture that share its id", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const copies: DataRow[] = [
      {
        id: "row-1",
        measured_at: "2026-08-14T09:30:00.000Z",
        phi2: 0.71,
        notes: "first copy",
        envelope: "{}",
      },
      {
        id: "row-1",
        measured_at: "2026-08-14T09:30:00.000Z",
        phi2: 0.71,
        notes: "second copy",
        envelope: "{}",
      },
    ];

    render(<DataTable columns={COLUMNS} rows={copies} />);
    const loggedErrors = errors.mock.calls.length;
    errors.mockRestore();

    expect(screen.getByText("first copy")).toBeInTheDocument();
    expect(screen.getByText("second copy")).toBeInTheDocument();
    expect(loggedErrors).toBe(0);
  });

  it("renders every row it is given when the caller does not page", () => {
    const many: DataRow[] = Array.from({ length: 11 }, (_, index) => ({
      id: `row-${String(index)}`,
      measured_at: "2026-08-14T09:30:00.000Z",
      phi2: index / 100,
      notes: `reading ${String(index)}`,
      envelope: "{}",
    }));

    render(<DataTable columns={COLUMNS} rows={many} />);

    // An unpaged table with a paging model would stop at tanstack's default
    // page size and hide the eleventh row.
    expect(screen.getByText("reading 10")).toBeInTheDocument();
  });

  it("shows skeletons instead of rows while a page is in flight", () => {
    const { container } = render(
      <DataTable columns={COLUMNS} rows={ROWS} isLoading loadingRowCount={3} />,
    );

    expect(screen.queryByText("field run")).not.toBeInTheDocument();
    expect(container.querySelectorAll("tbody tr")).toHaveLength(3);
  });

  it("reports header clicks on sortable columns to the caller", async () => {
    const onSort = vi.fn();
    const user = userEvent.setup();

    render(
      <DataTable
        columns={COLUMNS}
        rows={ROWS}
        sorting={{ column: "phi2", direction: "ASC", onSort }}
      />,
    );

    await user.click(screen.getByText("phi2"));

    expect(onSort).toHaveBeenCalledWith("phi2", "DOUBLE");
  });

  it("marks the rows an error column flags", () => {
    const failed: DataRow[] = [{ id: "row-3", phi2: 0.4, error_message: "sensor timeout" }];

    const { container } = render(
      <DataTable
        columns={[...COLUMNS, { name: "error_message", type_name: "STRING", type_text: "STRING" }]}
        rows={failed}
        errorColumn="error_message"
      />,
    );

    expect(container.querySelector("tbody tr")?.className).toContain("border-l-destructive");
  });

  it("tints only the rows that just landed", () => {
    const { container } = render(
      <DataTable columns={COLUMNS} rows={ROWS} landedRowIds={new Set(["row-2"])} />,
    );
    const [first, second] = Array.from(container.querySelectorAll("tbody tr"));

    expect(second.className).toContain("animate-row-landed");
    expect(first.className).not.toContain("animate-row-landed");
  });

  it("keeps its cells mounted when a selection changes, though the caller passes it inline", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <DataTable columns={COLUMNS} rows={ROWS} selection={{ state: {}, onChange }} />,
    );
    const value = screen.getByText("0.68");

    rerender(
      <DataTable
        columns={COLUMNS}
        rows={ROWS}
        selection={{ state: { "row-1": true }, onChange }}
      />,
    );

    expect(screen.getByText("0.68")).toBe(value);
  });

  it("toggles selection through the header and the row checkboxes", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();

    render(<DataTable columns={COLUMNS} rows={ROWS} selection={{ state: {}, onChange }} />);

    await user.click(screen.getByLabelText("Select all"));
    expect(onChange).toHaveBeenCalled();

    onChange.mockClear();
    await user.click(screen.getAllByLabelText("Select row")[0]);
    expect(onChange).toHaveBeenCalled();
  });

  it("expands a JSON cell into its own row and collapses it again", async () => {
    const user = userEvent.setup();
    const { container } = render(<DataTable columns={COLUMNS} rows={ROWS} />);
    const bodyRows = () => container.querySelectorAll("tbody tr").length;

    expect(bodyRows()).toBe(2);

    await user.click(screen.getAllByRole("button")[0]);
    expect(bodyRows()).toBe(3);

    await user.click(screen.getAllByRole("button")[0]);
    expect(bodyRows()).toBe(2);
  });

  it("keeps the other cells mounted while a cell expands and collapses", async () => {
    const user = userEvent.setup();
    render(<DataTable columns={COLUMNS} rows={ROWS} />);
    const value = screen.getByText("0.68");

    await user.click(screen.getAllByRole("button")[0]);
    await user.click(screen.getAllByRole("button")[0]);

    expect(screen.getByText("0.68")).toBe(value);
  });

  it("expands a trace chart in the same slot as other expandable cells, and highlights the expanded row", async () => {
    const user = userEvent.setup();
    const columnsWithTrace: ExperimentDataColumn[] = [
      ...COLUMNS,
      { name: "trace", type_name: "ARRAY<DOUBLE>", type_text: "ARRAY<DOUBLE>" },
    ];
    const rowsWithTrace: DataRow[] = ROWS.map((row) => ({
      ...row,
      trace: JSON.stringify([1, 2, 3]),
    }));

    const { container } = render(<DataTable columns={columnsWithTrace} rows={rowsWithTrace} />);
    const bodyRows = () => container.querySelectorAll("tbody tr").length;
    const firstRow = () => container.querySelectorAll("tbody tr")[0] as HTMLElement;
    const firstRowClassName = () => firstRow().className;
    // The sparkline cell has no button role (it's a plain clickable div, kept
    // visually identical to the always-visible sparkline preview).
    const traceCellTrigger = () =>
      firstRow().querySelector('svg[width="80"]')?.closest("div") as HTMLElement;

    expect(bodyRows()).toBe(2);
    expect(firstRowClassName()).not.toContain("border-l-status-active-foreground");

    // Expand the first row's VARIANT cell (envelope).
    await user.click(screen.getAllByRole("button")[0]);
    expect(bodyRows()).toBe(3);

    // Expanding the same row's trace chart switches the expanded content in
    // place rather than opening a second expanded row.
    await user.click(traceCellTrigger());
    expect(bodyRows()).toBe(3);
    expect(screen.getByTestId("line-chart")).toBeInTheDocument();
    expect(firstRowClassName()).toContain("border-l-status-active-foreground");

    // Closing via the expanded content's own close button works too, without
    // needing to find the original trigger cell again (e.g. after scrolling
    // the table far horizontally, the trigger cell could be off-screen).
    await user.click(screen.getByRole("button", { name: "common.close" }));
    expect(bodyRows()).toBe(2);
    expect(firstRowClassName()).not.toContain("border-l-status-active-foreground");
  });

  it("renders the toolbar the surface passes in", () => {
    render(<DataTable columns={COLUMNS} rows={ROWS} toolbar={<p>filters go here</p>} />);

    expect(screen.getByText("filters go here")).toBeInTheDocument();
  });
});
