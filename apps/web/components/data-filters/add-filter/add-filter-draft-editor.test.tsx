import { server } from "@/test/msw/server";
import { renderWithForm, screen, userEvent, waitFor } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { ExperimentDataFilter } from "@repo/api/domains/experiment/data/experiment-data.schema";
import type { ExperimentDataColumn } from "@repo/api/domains/experiment/data/experiment-data.schema";

import { AddFilterDraftEditor } from "./add-filter-draft-editor";

const stringColumn: ExperimentDataColumn = {
  name: "label",
  type_name: "STRING",
  type_text: "STRING",
};

function mountDistinct() {
  return server.mount(contract.experiments.getDistinctColumnValues, {
    body: { values: [], truncated: false },
  });
}

interface RenderOptions {
  column?: ExperimentDataColumn;
  draft?: ExperimentDataFilter;
  onBack?: () => void;
  onCancel?: () => void;
  onApply?: () => void;
}

function renderEditor({
  column = stringColumn,
  draft = { column: "label", operator: "equals", value: "hello" },
  onBack = vi.fn(),
  onCancel = vi.fn(),
  onApply = vi.fn(),
}: RenderOptions = {}) {
  return renderWithForm<ExperimentDataFilter>(
    () => (
      <AddFilterDraftEditor
        column={column}
        experimentId="exp-1"
        tableName="raw_data"
        onBack={onBack}
        onCancel={onCancel}
        onApply={onApply}
      />
    ),
    { useFormProps: { defaultValues: draft, mode: "onChange" } },
  );
}

describe("AddFilterDraftEditor", () => {
  it("renders the column name in the back affordance", () => {
    mountDistinct();
    renderEditor();
    expect(screen.getByRole("button", { name: /label/ })).toBeInTheDocument();
  });

  it("preserves selected values when switching from in to not in", async () => {
    mountDistinct();
    const user = userEvent.setup();
    const { form } = renderEditor({
      draft: { column: "label", operator: "in", value: ["Recovery", "Control"] },
    });

    const operator = screen.getAllByRole("combobox")[0];
    expect(operator).toHaveTextContent("in");
    await user.click(operator);
    await user.click(screen.getByRole("option", { name: "dataFilters.operatorNotIn" }));

    expect(form.getValues()).toEqual({
      column: "label",
      operator: "not_in",
      value: ["Recovery", "Control"],
    });
  });

  it("warns about the ignored token and allows the exclusion after switching to not in", async () => {
    const user = userEvent.setup();
    const { form } = renderEditor({
      column: { name: "dose", type_name: "DOUBLE", type_text: "DOUBLE" },
      draft: { column: "dose", operator: "in", value: [2, "bad"] },
    });
    const apply = screen.getByRole("button", { name: "dataFilters.apply" });
    await waitFor(() => expect(apply).toBeEnabled());
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: "dataFilters.operatorNotIn" }));

    const input = screen.getByPlaceholderText("dataFilters.placeholderCommaSeparated");
    expect(form.getValues("value")).toEqual([2, "bad"]);
    expect(input).toHaveValue("2, bad");
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(screen.getByRole("status")).toHaveTextContent("dataFilters.ignoredNonNumbers");
    expect(apply).toBeEnabled();
  });

  it("disables apply when the draft has an empty value", async () => {
    mountDistinct();
    const { form } = renderEditor({
      draft: { column: "label", operator: "equals", value: "" },
    });
    await form.trigger();
    expect(screen.getByRole("button", { name: "dataFilters.apply" })).toBeDisabled();
  });

  it("invokes onApply when apply is clicked on a complete draft", async () => {
    mountDistinct();
    const onApply = vi.fn();
    const { form } = renderEditor({ onApply });
    await form.trigger();
    await userEvent.setup().click(screen.getByRole("button", { name: "dataFilters.apply" }));
    expect(onApply).toHaveBeenCalledTimes(1);
  });

  it("invokes onCancel when cancel is clicked", async () => {
    mountDistinct();
    const onCancel = vi.fn();
    renderEditor({ onCancel });
    await userEvent.setup().click(screen.getByRole("button", { name: "dataFilters.cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("invokes onBack from the back affordance", async () => {
    mountDistinct();
    const onBack = vi.fn();
    renderEditor({ onBack });
    await userEvent.setup().click(screen.getByRole("button", { name: /label/ }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
