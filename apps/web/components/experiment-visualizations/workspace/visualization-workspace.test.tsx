import {
  createExperimentDataTable,
  createExperimentTable,
  createVisualization,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor } from "@/test/test-utils";
import { useForm, FormProvider, useFormContext } from "react-hook-form";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";
import { zUpdateExperimentVisualizationBody } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

import { AutosaveStatusProvider } from "../../shared/autosave/autosave-status-context";
import { lineChartType } from "../charts/basic/line";
import { scatterChartType } from "../charts/basic/scatter";
import type { ChartFormValues } from "../charts/chart-config";
import { DataSourcesFieldArrayProvider } from "./context/data-sources-field-array-context";
import { useVisualizationAutosave } from "./hooks/use-visualization-autosave";
import { VisualizationWorkspace } from "./visualization-workspace";

function defaults(overrides: Partial<ChartFormValues> = {}): ChartFormValues {
  return {
    name: "Untitled",
    description: "",
    chartFamily: lineChartType.family,
    chartType: lineChartType.type,
    config: lineChartType.defaultConfig(),
    dataConfig: lineChartType.defaultDataConfig(),
    ...overrides,
  };
}

function Harness({
  formDefaults = defaults(),
  autosave = false,
}: { formDefaults?: ChartFormValues; autosave?: boolean } = {}) {
  const form = useForm<ChartFormValues>({ defaultValues: formDefaults });
  return (
    <FormProvider {...form}>
      <DataSourcesFieldArrayProvider form={form}>
        <AutosaveStatusProvider>
          {autosave ? (
            <AutosavingWorkspace />
          ) : (
            <VisualizationWorkspace experimentId="exp-1" visualizationId="viz-1" />
          )}
        </AutosaveStatusProvider>
      </DataSourcesFieldArrayProvider>
    </FormProvider>
  );
}

function AutosavingWorkspace() {
  const form = useFormContext<ChartFormValues>();
  useVisualizationAutosave({ form, experimentId: "exp-1", visualizationId: "viz-1" });
  return <VisualizationWorkspace experimentId="exp-1" visualizationId="viz-1" />;
}

function mountTablesAndData(tableNames: string[] = ["readings"]) {
  server.mount(contract.experiments.getExperimentTables, {
    // Pin displayName so tests don't depend on the factory's module-scoped
    // sequence counter (other tests in the same worker bump it).
    body: tableNames.map((identifier) =>
      createExperimentTable({ identifier, displayName: identifier }),
    ),
  });
  server.mount(contract.experiments.queryExperimentData, {
    body: [
      createExperimentDataTable({
        data: {
          columns: [
            { name: "time", type_name: "DOUBLE", type_text: "DOUBLE" },
            { name: "temp", type_name: "DOUBLE", type_text: "DOUBLE" },
          ],
          rows: [],
          totalRows: 0,
          truncated: false,
        },
      }),
    ],
  });
}

describe("VisualizationWorkspace", () => {
  it("follows the store's table changes when the store answers its listing", async () => {
    mountTablesAndData();
    server.mount(contract.experiments.getExperimentTables, {
      body: [createExperimentTable({ identifier: "readings", displayName: "readings" })],
      headers: { "x-data-source": "store" },
    });
    const changes = server.mount(contract.experiments.watchExperimentTables, { status: 404 });
    render(<Harness />);

    await waitFor(() => expect(changes.called).toBe(true));
  });

  it("renders the chart-type picker, the canvas area, and the inspector by default", async () => {
    mountTablesAndData();
    render(<Harness />);

    expect(
      screen.getByRole("button", { name: /workspace\.charts\.pickerLabel/ }),
    ).toBeInTheDocument();

    // Wait for the inspector to swap from the loading card to the dataset
    // section. The "dataset" string appears as both a heading and an
    // sr-only FormLabel — query the heading so the assertion is precise.
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "workspace.inspector.dataset" }),
      ).toBeInTheDocument(),
    );
  });

  it("collapses the inspector when the panel toggle is clicked", async () => {
    mountTablesAndData();
    const user = userEvent.setup();
    render(<Harness />);

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "workspace.inspector.dataset" }),
      ).toBeInTheDocument(),
    );

    await user.click(screen.getByRole("button", { name: "workspace.inspector.collapse" }));
    expect(
      screen.queryByRole("heading", { name: "workspace.inspector.dataset" }),
    ).not.toBeInTheDocument();

    // Re-expand and the dataset section comes back.
    await user.click(screen.getByRole("button", { name: "workspace.inspector.expand" }));
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "workspace.inspector.dataset" }),
      ).toBeInTheDocument(),
    );
  });

  it("switches chart types directly when the form has no meaningful column picks", async () => {
    mountTablesAndData();
    const user = userEvent.setup();
    let formRef!: ReturnType<typeof useForm<ChartFormValues>>;

    function CaptureHarness() {
      formRef = useForm<ChartFormValues>({ defaultValues: defaults() });
      return (
        <FormProvider {...formRef}>
          <DataSourcesFieldArrayProvider form={formRef}>
            <AutosaveStatusProvider>
              <VisualizationWorkspace experimentId="exp-1" visualizationId="viz-1" />
            </AutosaveStatusProvider>
          </DataSourcesFieldArrayProvider>
        </FormProvider>
      );
    }

    render(<CaptureHarness />);

    await user.click(screen.getByRole("button", { name: /workspace\.charts\.pickerLabel/ }));
    await user.click(
      await screen.findByRole("button", { name: /workspace\.charts\.types\.scatter/ }),
    );

    expect(formRef.getValues("chartType")).toBe("scatter");
    // No confirm dialog appeared.
    expect(screen.queryByText("workspace.charts.switchConfirmTitle")).not.toBeInTheDocument();
  });

  it("opens a confirm dialog before switching chart types when columns have been picked", async () => {
    mountTablesAndData();
    const user = userEvent.setup();
    render(
      <Harness
        formDefaults={defaults({
          dataConfig: {
            tableName: "readings",
            dataSources: [
              { tableName: "readings", columnName: "time", role: "x" },
              { tableName: "readings", columnName: "temp", role: "y" },
            ],
          },
        })}
      />,
    );

    await user.click(screen.getByRole("button", { name: /workspace\.charts\.pickerLabel/ }));
    await user.click(
      await screen.findByRole("button", { name: /workspace\.charts\.types\.scatter/ }),
    );

    expect(await screen.findByText("workspace.charts.switchConfirmTitle")).toBeInTheDocument();
  });

  it("applies the pending chart type when the confirm button is pressed", async () => {
    mountTablesAndData();
    const user = userEvent.setup();
    let formRef!: ReturnType<typeof useForm<ChartFormValues>>;

    function CaptureHarness() {
      formRef = useForm<ChartFormValues>({
        defaultValues: defaults({
          dataConfig: {
            tableName: "readings",
            dataSources: [{ tableName: "readings", columnName: "time", role: "x" }],
          },
        }),
      });
      return (
        <FormProvider {...formRef}>
          <DataSourcesFieldArrayProvider form={formRef}>
            <AutosaveStatusProvider>
              <VisualizationWorkspace experimentId="exp-1" visualizationId="viz-1" />
            </AutosaveStatusProvider>
          </DataSourcesFieldArrayProvider>
        </FormProvider>
      );
    }

    render(<CaptureHarness />);

    await user.click(screen.getByRole("button", { name: /workspace\.charts\.pickerLabel/ }));
    await user.click(
      await screen.findByRole("button", { name: /workspace\.charts\.types\.scatter/ }),
    );
    await user.click(await screen.findByRole("button", { name: "workspace.charts.switchConfirm" }));

    expect(formRef.getValues("chartType")).toBe("scatter");
    expect(formRef.getValues("chartFamily")).toBe(scatterChartType.family);
  });

  it("autosaves the axis-aligned lines when switching to a chart that cannot draw sloped lines", async () => {
    mountTablesAndData();
    const user = userEvent.setup();
    const update = server.mount(contract.experiments.updateExperimentVisualization, {
      body: createVisualization({
        id: "viz-1",
        chartFamily: "scientific",
        chartType: "correlation-matrix",
      }),
    });
    const axisAlignedLines = [
      { axis: "x", value: 2, label: "Threshold" },
      { axis: "y", value: 5, dash: "dot" },
    ] as const;
    render(
      <Harness
        autosave
        formDefaults={defaults({
          dataConfig: {
            tableName: "readings",
            dataSources: [{ tableName: "readings", columnName: "time", role: "x" }],
          },
          config: {
            ...lineChartType.defaultConfig(),
            referenceLines: [...axisAlignedLines, { axis: "sloped", slope: 1, intercept: 0 }],
          },
        })}
      />,
    );

    await user.click(screen.getByRole("button", { name: /workspace\.charts\.pickerLabel/ }));
    await user.click(screen.getByRole("tab", { name: "workspace.families.scientific" }));
    await user.click(
      screen.getByRole("button", { name: "workspace.charts.types.correlationMatrix" }),
    );
    await user.click(await screen.findByRole("button", { name: "workspace.charts.switchConfirm" }));

    await waitFor(
      () => {
        expect(zUpdateExperimentVisualizationBody.parse(update.body)).toMatchObject({
          chartType: "correlation-matrix",
          chartFamily: "scientific",
          config: { referenceLines: axisAlignedLines },
        });
      },
      { timeout: 3000 },
    );
  });

  it("dismisses the confirm dialog without changing the chart type when cancelled", async () => {
    mountTablesAndData();
    const user = userEvent.setup();
    let formRef!: ReturnType<typeof useForm<ChartFormValues>>;

    function CaptureHarness() {
      formRef = useForm<ChartFormValues>({
        defaultValues: defaults({
          dataConfig: {
            tableName: "readings",
            dataSources: [{ tableName: "readings", columnName: "time", role: "x" }],
          },
        }),
      });
      return (
        <FormProvider {...formRef}>
          <DataSourcesFieldArrayProvider form={formRef}>
            <AutosaveStatusProvider>
              <VisualizationWorkspace experimentId="exp-1" visualizationId="viz-1" />
            </AutosaveStatusProvider>
          </DataSourcesFieldArrayProvider>
        </FormProvider>
      );
    }

    render(<CaptureHarness />);

    await user.click(screen.getByRole("button", { name: /workspace\.charts\.pickerLabel/ }));
    await user.click(
      await screen.findByRole("button", { name: /workspace\.charts\.types\.scatter/ }),
    );
    await user.click(await screen.findByRole("button", { name: /ui\.actions\.back/ }));

    expect(formRef.getValues("chartType")).toBe("line");
    await waitFor(() =>
      expect(screen.queryByText("workspace.charts.switchConfirmTitle")).not.toBeInTheDocument(),
    );
  });

  it("clears each data source's columnName + alias when the user picks a new table", async () => {
    mountTablesAndData(["readings", "events"]);
    const user = userEvent.setup();
    let formRef!: ReturnType<typeof useForm<ChartFormValues>>;

    function CaptureHarness() {
      formRef = useForm<ChartFormValues>({
        defaultValues: defaults({
          dataConfig: {
            tableName: "readings",
            dataSources: [
              { tableName: "readings", columnName: "time", role: "x", alias: "Time" },
              { tableName: "readings", columnName: "temp", role: "y", alias: "Temp" },
            ],
          },
        }),
      });
      return (
        <FormProvider {...formRef}>
          <DataSourcesFieldArrayProvider form={formRef}>
            <AutosaveStatusProvider>
              <VisualizationWorkspace experimentId="exp-1" visualizationId="viz-1" />
            </AutosaveStatusProvider>
          </DataSourcesFieldArrayProvider>
        </FormProvider>
      );
    }

    render(<CaptureHarness />);

    // Wait for the dataset section to render (tables resolved). The first
    // combobox is the dataset Select; the others are the per-axis column
    // pickers further down the inspector.
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "workspace.inspector.dataset" }),
      ).toBeInTheDocument(),
    );
    const triggers = screen.getAllByRole("combobox");
    await user.click(triggers[0]);
    // Pick the OTHER table by its identifier (factory's displayName is
    // pinned to the identifier in `mountTablesAndData`).
    await user.click(await screen.findByText("events"));

    const sources = formRef.getValues("dataConfig.dataSources");
    expect(sources.every((s) => s.columnName === "")).toBe(true);
    expect(sources.every((s) => s.alias === "")).toBe(true);
    expect(formRef.getValues("config.xAxisTitle")).toBe("");
    expect(formRef.getValues("config.yAxisTitle")).toBe("");
  });
});
