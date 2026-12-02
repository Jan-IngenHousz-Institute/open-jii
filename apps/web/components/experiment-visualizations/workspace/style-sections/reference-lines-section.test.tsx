import { renderWithForm, screen, userEvent } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { lineChartType } from "../../charts/basic/line";
import type { ChartFormValues } from "../../charts/chart-config";
import type { ReferenceLine } from "../../charts/chart-options";
import { ReferenceLinesSection } from "./reference-lines-section";

function defaults(refs: ReferenceLine[] = []): ChartFormValues {
  return {
    name: "Untitled",
    description: "",
    chartFamily: lineChartType.family,
    chartType: lineChartType.type,
    config: { ...lineChartType.defaultConfig(), referenceLines: refs },
    dataConfig: lineChartType.defaultDataConfig(),
  };
}

describe("ReferenceLinesSection", () => {
  it("renders the section heading", () => {
    renderWithForm<ChartFormValues>((form) => <ReferenceLinesSection form={form} />, {
      useFormProps: { defaultValues: defaults() },
    });
    expect(
      screen.getByRole("heading", { name: "workspace.style.referenceLines" }),
    ).toBeInTheDocument();
  });

  it("shows the empty-state copy when no reference lines exist (expanded)", async () => {
    const user = userEvent.setup();
    renderWithForm<ChartFormValues>((form) => <ReferenceLinesSection form={form} />, {
      useFormProps: { defaultValues: defaults() },
    });

    await user.click(screen.getByRole("button", { name: "workspace.style.referenceLines" }));
    expect(await screen.findByText("workspace.style.referenceLinesEmpty")).toBeInTheDocument();
  });

  it("leaves a chart with no reference lines untouched when it mounts", () => {
    const { form } = renderWithForm<ChartFormValues>(
      (form) => <ReferenceLinesSection form={form} />,
      { useFormProps: { defaultValues: { ...defaults(), config: lineChartType.defaultConfig() } } },
    );

    expect(form.getValues("config.referenceLines")).toBeUndefined();
  });

  it("appends a reference line when the add button is pressed", async () => {
    const user = userEvent.setup();
    const { form } = renderWithForm<ChartFormValues>(
      (form) => <ReferenceLinesSection form={form} />,
      { useFormProps: { defaultValues: defaults() } },
    );

    await user.click(screen.getByRole("button", { name: "workspace.style.referenceLines" }));
    await user.click(
      await screen.findByRole("button", { name: /workspace\.style\.referenceLineAdd/ }),
    );

    const refs = form.getValues("config.referenceLines") ?? [];
    expect(refs).toHaveLength(1);
    expect(refs[0].axis).toBe("y");
  });

  it("renders one row per existing reference line", async () => {
    const user = userEvent.setup();
    renderWithForm<ChartFormValues>((form) => <ReferenceLinesSection form={form} />, {
      useFormProps: {
        defaultValues: defaults([
          { axis: "y", value: 1, label: "", color: "#9ca3af", dash: "dash" },
          { axis: "x", value: 2, label: "", color: "#9ca3af", dash: "dash" },
        ]),
      },
    });

    await user.click(screen.getByRole("button", { name: "workspace.style.referenceLines" }));
    expect(
      await screen.findAllByRole("button", { name: "workspace.style.referenceLineRemove" }),
    ).toHaveLength(2);
  });

  it("uses a 1:1 equation when switching to Sloped and keeps the line style", async () => {
    const user = userEvent.setup();
    const { form } = renderWithForm<ChartFormValues>(
      (form) => <ReferenceLinesSection form={form} flat />,
      {
        useFormProps: {
          defaultValues: defaults([
            { axis: "y", value: 8, label: "Target", color: "#ff0000", dash: "dot" },
          ]),
        },
      },
    );

    await user.click(screen.getByRole("combobox", { name: "workspace.style.referenceLineAxis" }));
    await user.click(screen.getByRole("option", { name: "workspace.style.referenceLineSloped" }));

    const slope = screen.getByRole("spinbutton", { name: "workspace.style.referenceLineSlope" });
    const intercept = screen.getByRole("spinbutton", {
      name: "workspace.style.referenceLineIntercept",
    });
    expect(slope).toHaveValue(1);
    expect(intercept).toHaveValue(0);
    expect(
      screen.queryByRole("spinbutton", { name: "workspace.style.referenceLineValue" }),
    ).toBeNull();

    await user.clear(slope);
    await user.type(slope, "-2.5");
    await user.clear(intercept);
    await user.type(intercept, "4");
    expect(form.getValues("config.referenceLines")).toEqual([
      { axis: "sloped", slope: -2.5, intercept: 4, label: "Target", color: "#ff0000", dash: "dot" },
    ]);

    await user.click(screen.getByRole("combobox", { name: "workspace.style.referenceLineAxis" }));
    await user.click(screen.getByRole("option", { name: "X" }));
    expect(
      screen.getByRole("spinbutton", { name: "workspace.style.referenceLineValue" }),
    ).toHaveValue(0);
    expect(form.getValues("config.referenceLines")).toEqual([
      { axis: "x", value: 0, label: "Target", color: "#ff0000", dash: "dot" },
    ]);
  });

  it.each<{ state: string; lines: ReferenceLine[] }>([
    { state: "no reference lines", lines: [] },
    { state: "only an axis-aligned line", lines: [{ axis: "y", value: 0 }] },
  ])("omits the numeric-axes note with $state", ({ lines }) => {
    const initial = defaults(lines);
    renderWithForm<ChartFormValues>((form) => <ReferenceLinesSection form={form} flat />, {
      useFormProps: {
        defaultValues: { ...initial, config: { ...initial.config, xAxisType: "date" } },
      },
    });

    expect(screen.getByRole("button", { name: "workspace.style.referenceLineAdd" })).toBeVisible();
    expect(
      screen.queryByText("workspace.style.referenceLineSlopedRequiresNumericAxes"),
    ).not.toBeInTheDocument();
  });

  it.each([{ xAxisType: "date" }, { yAxisType: "category" }] as const)(
    "disables Sloped and explains why on a non-numeric axis (%o)",
    async (axes) => {
      const user = userEvent.setup();
      const initial = defaults([{ axis: "sloped", slope: 1, intercept: 0 }]);
      const { form } = renderWithForm<ChartFormValues>(
        (form) => <ReferenceLinesSection form={form} flat />,
        { useFormProps: { defaultValues: { ...initial, config: { ...initial.config, ...axes } } } },
      );

      expect(
        screen.getByText("workspace.style.referenceLineSlopedRequiresNumericAxes"),
      ).toBeInTheDocument();
      await user.click(screen.getByRole("combobox", { name: "workspace.style.referenceLineAxis" }));
      expect(
        screen.getByRole("option", { name: "workspace.style.referenceLineSloped" }),
      ).toHaveAttribute("aria-disabled", "true");
      expect(form.getValues("config.referenceLines")).toEqual(initial.config.referenceLines);
    },
  );

  it.each(["box-plot", "violin-plot", "histogram"] as const)(
    "does not offer Sloped for %s",
    async (chartType) => {
      const user = userEvent.setup();
      renderWithForm<ChartFormValues>((form) => <ReferenceLinesSection form={form} flat />, {
        useFormProps: {
          defaultValues: { ...defaults([{ axis: "y", value: 5 }]), chartType },
        },
      });

      await user.click(screen.getByRole("combobox", { name: "workspace.style.referenceLineAxis" }));
      expect(screen.getByRole("option", { name: "X" })).toBeInTheDocument();
      expect(
        screen.queryByRole("option", { name: "workspace.style.referenceLineSloped" }),
      ).toBeNull();
    },
  );

  it("removes a reference line when its row's trash button is clicked", async () => {
    const user = userEvent.setup();
    const { form } = renderWithForm<ChartFormValues>(
      (form) => <ReferenceLinesSection form={form} />,
      {
        useFormProps: {
          defaultValues: defaults([
            { axis: "y", value: 1, label: "", color: "#9ca3af", dash: "dash" },
            { axis: "x", value: 2, label: "", color: "#9ca3af", dash: "dash" },
          ]),
        },
      },
    );

    await user.click(screen.getByRole("button", { name: "workspace.style.referenceLines" }));
    const removes = await screen.findAllByRole("button", {
      name: "workspace.style.referenceLineRemove",
    });
    await user.click(removes[0]);

    const refs = form.getValues("config.referenceLines") ?? [];
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({ axis: "x", value: 2 });
  });

  it("shows the remaining line's values after an earlier one is removed", async () => {
    const user = userEvent.setup();
    renderWithForm<ChartFormValues>((form) => <ReferenceLinesSection form={form} />, {
      useFormProps: {
        defaultValues: defaults([
          { axis: "y", value: 1, label: "Baseline", color: "#9ca3af", dash: "dash" },
          { axis: "x", value: 2, label: "Target", color: "#9ca3af", dash: "dash" },
        ]),
      },
    });

    await user.click(screen.getByRole("button", { name: "workspace.style.referenceLines" }));
    const removes = await screen.findAllByRole("button", {
      name: "workspace.style.referenceLineRemove",
    });
    await user.click(removes[0]);

    expect(screen.getByDisplayValue("Target")).toBeInTheDocument();
    expect(screen.getByDisplayValue("2")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("Baseline")).not.toBeInTheDocument();
  });
});
