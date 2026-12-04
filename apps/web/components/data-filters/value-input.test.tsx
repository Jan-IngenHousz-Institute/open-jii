import { server } from "@/test/msw/server";
import { render, screen, userEvent } from "@/test/test-utils";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { ExperimentDataColumn } from "@repo/api/domains/experiment/data/experiment-data.schema";
import type { ExperimentDataFilterValue } from "@repo/api/domains/experiment/data/experiment-data.schema";

import { FilterValueInput } from "./value-input";

const stringColumn: ExperimentDataColumn = {
  name: "label",
  type_name: "STRING",
  type_text: "STRING",
};
const numericColumn: ExperimentDataColumn = {
  name: "value",
  type_name: "DOUBLE",
  type_text: "DOUBLE",
};
const timestampColumn: ExperimentDataColumn = {
  name: "ts",
  type_name: "TIMESTAMP",
  type_text: "TIMESTAMP",
};

function mountDistinct() {
  return server.mount(contract.experiments.getDistinctColumnValues, {
    body: { values: [], truncated: false },
  });
}

describe("FilterValueInput", () => {
  it("renders the date range input when operator is between on a temporal column", () => {
    render(
      <FilterValueInput
        column={timestampColumn}
        operator="between"
        value={[]}
        onChange={vi.fn()}
        experimentId="exp-1"
        tableName="raw_data"
      />,
    );
    expect(screen.getByRole("button", { name: "dataFilters.pickRange" })).toBeInTheDocument();
  });

  it("renders the numeric range input when operator is between on a numeric column", () => {
    render(
      <FilterValueInput
        column={numericColumn}
        operator="between"
        value={[]}
        onChange={vi.fn()}
        experimentId="exp-1"
        tableName="raw_data"
      />,
    );
    expect(screen.getByPlaceholderText("dataFilters.rangeFrom")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("dataFilters.rangeTo")).toBeInTheDocument();
  });

  it.each(["in", "not_in"] as const)("uses the categorical multi-select for %s", (operator) => {
    mountDistinct();
    render(
      <FilterValueInput
        column={stringColumn}
        operator={operator}
        value={[]}
        onChange={vi.fn()}
        experimentId="exp-1"
        tableName="raw_data"
      />,
    );
    expect(screen.getByRole("combobox")).toHaveTextContent("dataFilters.pickValues");
  });

  it.each(["in", "not_in"] as const)(
    "accepts a list typed one character at a time for numeric %s",
    async (operator) => {
      function ControlledInput() {
        const [value, setValue] = useState<ExperimentDataFilterValue>([]);
        return (
          <>
            <FilterValueInput
              column={numericColumn}
              operator={operator}
              value={value}
              onChange={setValue}
              experimentId="exp-1"
              tableName="raw_data"
            />
            <output>{JSON.stringify(value)}</output>
          </>
        );
      }

      const user = userEvent.setup();
      render(<ControlledInput />);
      await user.type(screen.getByPlaceholderText("dataFilters.placeholderCommaSeparated"), "1, 2");
      expect(screen.getByRole("status")).toHaveTextContent("[1,2]");
    },
  );

  it.each([
    ["in", "DOUBLE", 0.6923076923076923],
    ["not_in", "DOUBLE", 0.6923076923076923],
    ["in", "BIGINT", Number.MAX_SAFE_INTEGER],
    ["not_in", "BIGINT", Number.MAX_SAFE_INTEGER],
  ] as const)("accepts %s on a %s column with value %s", async (operator, type, value) => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <FilterValueInput
        column={{ name: "value", type_name: type, type_text: type }}
        operator={operator}
        value={[]}
        onChange={onChange}
        experimentId="exp-1"
        tableName="raw_data"
      />,
    );
    const input = screen.getByPlaceholderText("dataFilters.placeholderCommaSeparated");
    await user.click(input);
    const text = String(value);
    await user.paste(text);
    expect(input).toHaveValue(text);
    expect(onChange).toHaveBeenLastCalledWith([value]);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("ignores BIGINT exclusion tokens beyond the safe integer range", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <FilterValueInput
        column={{ name: "id", type_name: "BIGINT", type_text: "BIGINT" }}
        operator="not_in"
        value={[]}
        onChange={onChange}
        experimentId="exp-1"
        tableName="raw_data"
      />,
    );
    await user.click(screen.getByRole("textbox"));
    await user.paste("9007199254740991, 9007199254740992, 9007199254740993");
    expect(onChange).toHaveBeenLastCalledWith([Number.MAX_SAFE_INTEGER]);
    expect(screen.getByRole("status")).toHaveTextContent("dataFilters.ignoredPreciseNumbers");
  });

  it("ignores exclusion decimals that would otherwise round to a different value", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <FilterValueInput
        column={{ name: "dose", type_name: "DECIMAL", type_text: "DECIMAL(20,18)" }}
        operator="not_in"
        value={[]}
        onChange={onChange}
        experimentId="exp-1"
        tableName="raw_data"
      />,
    );
    const input = screen.getByPlaceholderText("dataFilters.placeholderCommaSeparated");
    await user.click(input);
    await user.paste("1.0000000000000001, 2.8300000000000001");
    expect(input).toHaveValue("1.0000000000000001, 2.8300000000000001");
    expect(onChange).toHaveBeenLastCalledWith([]);
    expect(screen.getByRole("status")).toHaveTextContent("dataFilters.ignoredPreciseNumbers");

    await user.clear(input);
    await user.paste("1, 2.5, -3e1");
    expect(onChange).toHaveBeenLastCalledWith([1, 2.5, -30]);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("warns when an exclusion token exceeds the column's decimal scale", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <FilterValueInput
        column={{ name: "dose", type_name: "DECIMAL", type_text: "DECIMAL(4,2)" }}
        operator="not_in"
        value={[]}
        onChange={onChange}
        experimentId="exp-1"
        tableName="raw_data"
      />,
    );

    const input = screen.getByPlaceholderText("dataFilters.placeholderCommaSeparated");
    await user.click(input);
    await user.paste("2.83, 2.835");
    expect(input).toHaveValue("2.83, 2.835");
    expect(onChange).toHaveBeenLastCalledWith([2.83]);
    expect(screen.getByRole("status")).toHaveTextContent("dataFilters.ignoredPreciseNumbers");
  });

  it("renders the date-time picker for temporal scalar operators", () => {
    render(
      <FilterValueInput
        column={timestampColumn}
        operator="equals"
        value=""
        onChange={vi.fn()}
        experimentId="exp-1"
        tableName="raw_data"
      />,
    );
    expect(screen.getByRole("button", { name: "dataFilters.pickDate" })).toBeInTheDocument();
  });

  it("renders the numeric input for numeric scalar operators", () => {
    render(
      <FilterValueInput
        column={numericColumn}
        operator="equals"
        value=""
        onChange={vi.fn()}
        experimentId="exp-1"
        tableName="raw_data"
      />,
    );
    expect(screen.getByRole("spinbutton")).toBeInTheDocument();
  });

  it("uses the substring placeholder for contains operator on unclassified columns", () => {
    render(
      <FilterValueInput
        column={undefined}
        operator="contains"
        value=""
        onChange={vi.fn()}
        experimentId="exp-1"
        tableName="raw_data"
      />,
    );
    expect(screen.getByPlaceholderText("dataFilters.placeholderSubstring")).toBeInTheDocument();
  });

  it("renders the categorical single-select for equals on a categorical column", () => {
    mountDistinct();
    render(
      <FilterValueInput
        column={stringColumn}
        operator="equals"
        value=""
        onChange={vi.fn()}
        experimentId="exp-1"
        tableName="raw_data"
      />,
    );
    expect(screen.getByRole("combobox")).toHaveTextContent("dataFilters.pickValue");
  });

  it("falls back to a generic text input when column is unknown", () => {
    render(
      <FilterValueInput
        column={undefined}
        operator="equals"
        value=""
        onChange={vi.fn()}
        experimentId="exp-1"
        tableName="raw_data"
      />,
    );
    expect(screen.getByPlaceholderText("dataFilters.placeholderValue")).toBeInTheDocument();
  });
});
