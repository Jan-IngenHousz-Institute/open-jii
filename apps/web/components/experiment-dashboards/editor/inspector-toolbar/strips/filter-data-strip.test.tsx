import { createDashboardLayout, createExperimentTable, createFilterWidget } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderWithForm, screen, userEvent } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import type { DashboardFormValues } from "../../../dashboard-form-shell";
import { DashboardEditorProvider } from "../../context/dashboard-editor-context";
import { FilterDataStrip } from "./filter-data-strip";

describe("FilterDataStrip", () => {
  it.each([
    { operator: "not_in", label: "dataFilters.operatorNotIn", defaultValue: [2, 4] },
    { operator: "equals", label: "=", defaultValue: undefined },
  ])("updates the saved list when switching from in to $operator", async (target) => {
    server.mount(contract.experiments.getExperimentTables, {
      body: [createExperimentTable({ identifier: "leaf", displayName: "Leaf" })],
    });
    server.mount(contract.experiments.getExperimentTableColumns, {
      body: { columns: [{ name: "dose", type_name: "DOUBLE", type_text: "DOUBLE" }] },
    });
    const widget = createFilterWidget({
      config: { tableName: "leaf", column: "dose", operator: "in", defaultValue: [2, 4] },
    });
    const { form } = renderWithForm<DashboardFormValues>(
      () => (
        <DashboardEditorProvider>
          <FilterDataStrip widget={widget} widgetIndex={0} experimentId="exp-1" />
        </DashboardEditorProvider>
      ),
      {
        useFormProps: {
          defaultValues: { name: "Dashboard", layout: createDashboardLayout(), widgets: [widget] },
        },
      },
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "editor.inspector.moreShelves" }));
    await user.click(
      await screen.findByRole("button", { name: /editor.filterConfig.pickOperator/ }),
    );
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: target.label }));

    expect(form.getValues("widgets.0.config")).toMatchObject({
      operator: target.operator,
      defaultValue: target.defaultValue,
    });
  });
});
