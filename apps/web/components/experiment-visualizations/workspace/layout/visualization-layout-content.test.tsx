import { createVisualization } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { useContext, useEffect } from "react";
import type { ReactNode } from "react";
import { useForm, FormProvider } from "react-hook-form";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { ExperimentVisualization } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import { useSession } from "@repo/auth/client";
import type { ChartFigureSource } from "@repo/ui/components/charts/figure-export";
import { ChartFigureRegistration } from "@repo/ui/components/charts/figure-export-context";

import {
  AutosaveStatusProvider,
  useReportAutosaveStatus,
} from "../../../shared/autosave/autosave-status-context";
import { lineChartType } from "../../charts/basic/line";
import type { ChartFormValues } from "../../charts/chart-config";
import { VisualizationLayoutContent } from "./visualization-layout-content";

function makeViz(overrides: Partial<ExperimentVisualization> = {}): ExperimentVisualization {
  return createVisualization({
    id: "viz-1",
    name: "My Chart",
    description: "Original desc",
    createdBy: "user-creator",
    createdByName: "Creator User",
    createdAt: new Date("2024-01-01").toISOString(),
    updatedAt: new Date("2024-01-15").toISOString(),
    ...overrides,
  });
}

function defaults(overrides: Partial<ChartFormValues> = {}): ChartFormValues {
  return {
    name: "My Chart",
    description: "Original desc",
    chartFamily: lineChartType.family,
    chartType: lineChartType.type,
    config: lineChartType.defaultConfig(),
    dataConfig: lineChartType.defaultDataConfig(),
    ...overrides,
  };
}

function Harness({
  viz,
  formDefaults = defaults(),
  experimentId = "exp-1",
  children = <div data-testid="children">child-body</div>,
}: {
  viz: ExperimentVisualization;
  formDefaults?: ChartFormValues;
  experimentId?: string;
  children?: ReactNode;
}) {
  const form = useForm<ChartFormValues>({ defaultValues: formDefaults });
  return (
    <FormProvider {...form}>
      <AutosaveStatusProvider>
        <VisualizationLayoutContent experimentId={experimentId} visualization={viz}>
          {children}
        </VisualizationLayoutContent>
      </AutosaveStatusProvider>
    </FormProvider>
  );
}

describe("VisualizationLayoutContent", () => {
  it("keeps export enabled for the current canvas until that canvas is removed", async () => {
    function Canvas({ chart }: { chart: ChartFigureSource }) {
      const register = useContext(ChartFigureRegistration);
      useEffect(() => register?.(chart), [chart, register]);
      return null;
    }
    const source = { render: () => Promise.resolve(new Blob()) };
    const replacement = { render: () => Promise.resolve(new Blob()) };
    const viz = makeViz();
    const user = userEvent.setup();
    const view = render(<Harness viz={viz}>{null}</Harness>);
    await user.click(screen.getByRole("button", { name: "ui.actions.title" }));
    const exportItem = () => screen.getByRole("menuitem", { name: "workspace.exportFigure.title" });
    expect(exportItem()).toHaveAttribute("aria-disabled", "true");

    view.rerender(
      <Harness viz={viz}>
        <Canvas key="first" chart={source} />
        <Canvas key="latest" chart={replacement} />
      </Harness>,
    );
    expect(exportItem()).not.toHaveAttribute("aria-disabled");
    view.rerender(
      <Harness viz={viz}>
        <Canvas key="latest" chart={replacement} />
      </Harness>,
    );
    expect(exportItem()).not.toHaveAttribute("aria-disabled");
    view.rerender(<Harness viz={viz}>{null}</Harness>);
    expect(exportItem()).toHaveAttribute("aria-disabled", "true");
  });

  it("renders the visualization name (from form), description, metadata, and children", () => {
    render(<Harness viz={makeViz()} />);

    expect(screen.getByText("My Chart")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Original desc")).toBeInTheDocument();
    expect(screen.getByText("Creator User")).toBeInTheDocument();
    expect(screen.getByTestId("children")).toBeInTheDocument();
  });

  it("falls back to the untitled placeholder when the form name is empty", () => {
    render(<Harness viz={makeViz({ name: "Whatever" })} formDefaults={defaults({ name: "" })} />);

    expect(screen.getByText("workspace.layout.untitled")).toBeInTheDocument();
  });

  it("offers export as the only action to a chart viewer", async () => {
    vi.mocked(useSession).mockReturnValue({
      data: { user: { id: "other-user" } },
      isPending: false,
    } as ReturnType<typeof useSession>);

    const user = userEvent.setup();
    render(<Harness viz={makeViz({ createdBy: "user-creator" })} />);
    await user.click(screen.getByRole("button", { name: "ui.actions.title" }));

    const menu = within(screen.getByRole("menu"));
    expect(menu.getAllByRole("menuitem")).toHaveLength(1);
    expect(menu.getByRole("menuitem", { name: "workspace.exportFigure.title" })).toBeVisible();
  });

  it("offers export, clear and delete to the chart creator", async () => {
    vi.mocked(useSession).mockReturnValue({
      data: { user: { id: "user-creator" } },
      isPending: false,
    } as ReturnType<typeof useSession>);

    const user = userEvent.setup();
    render(<Harness viz={makeViz({ createdBy: "user-creator" })} />);

    expect(screen.getByDisplayValue("Original desc")).not.toBeDisabled();
    await user.click(screen.getByRole("button", { name: "ui.actions.title" }));

    const menu = within(screen.getByRole("menu"));
    expect(menu.getAllByRole("menuitem")).toHaveLength(3);
    expect(menu.getByRole("menuitem", { name: "workspace.exportFigure.title" })).toBeVisible();
    expect(
      menu.getByRole("menuitem", { name: "workspace.detailsSidebar.clearVisualization" }),
    ).toBeVisible();
    expect(
      menu.getByRole("menuitem", { name: "workspace.detailsSidebar.deleteVisualization" }),
    ).toBeVisible();
  });

  it("writes typed characters back into the form's description field", async () => {
    vi.mocked(useSession).mockReturnValue({
      data: { user: { id: "user-creator" } },
      isPending: false,
    } as ReturnType<typeof useSession>);
    const user = userEvent.setup();
    let formRef!: ReturnType<typeof useForm<ChartFormValues>>;

    function CaptureHarness({ viz }: { viz: ExperimentVisualization }) {
      formRef = useForm<ChartFormValues>({ defaultValues: defaults() });
      return (
        <FormProvider {...formRef}>
          <AutosaveStatusProvider>
            <VisualizationLayoutContent experimentId="exp-1" visualization={viz}>
              <div />
            </VisualizationLayoutContent>
          </AutosaveStatusProvider>
        </FormProvider>
      );
    }

    render(<CaptureHarness viz={makeViz({ createdBy: "user-creator" })} />);

    const textarea = screen.getByDisplayValue("Original desc");
    await user.clear(textarea);
    await user.type(textarea, "Updated");
    expect(formRef.getValues("description")).toBe("Updated");
  });

  it("shows the saved indicator at idle and the saving indicator when status reports saving", () => {
    function Report({ status }: { status: "idle" | "saving" }) {
      useReportAutosaveStatus({ status, error: null });
      return null;
    }
    function StatusHarness({ status }: { status: "idle" | "saving" }) {
      const form = useForm<ChartFormValues>({ defaultValues: defaults() });
      return (
        <FormProvider {...form}>
          <AutosaveStatusProvider>
            <VisualizationLayoutContent experimentId="exp-1" visualization={makeViz()}>
              <Report status={status} />
            </VisualizationLayoutContent>
          </AutosaveStatusProvider>
        </FormProvider>
      );
    }
    const { rerender } = render(<StatusHarness status="idle" />);
    expect(screen.getByText("autosave.saved")).toBeInTheDocument();
    rerender(<StatusHarness status="saving" />);
    expect(screen.getByText("autosave.saving")).toBeInTheDocument();
  });

  it("opens the delete dialog from the settings menu and fires deletion via the API", async () => {
    vi.mocked(useSession).mockReturnValue({
      data: { user: { id: "user-creator" } },
      isPending: false,
    } as ReturnType<typeof useSession>);
    const spy = server.mount(contract.experiments.deleteExperimentVisualization, {});
    const user = userEvent.setup();

    render(<Harness viz={makeViz({ id: "viz-9", createdBy: "user-creator" })} />);

    await user.click(screen.getByRole("button", { name: /ui\.actions\.title/ }));
    await user.click(await screen.findByText("workspace.detailsSidebar.deleteVisualization"));
    await user.click(
      screen.getByRole("button", { name: "workspace.detailsSidebar.deleteConfirm" }),
    );

    await waitFor(() => expect(spy.called).toBe(true));
    expect(spy.params).toMatchObject({ id: "exp-1", visualizationId: "viz-9" });
  });

  it("clears config + dataConfig back to chart-type defaults when the clear dialog is confirmed", async () => {
    vi.mocked(useSession).mockReturnValue({
      data: { user: { id: "user-creator" } },
      isPending: false,
    } as ReturnType<typeof useSession>);
    const user = userEvent.setup();

    let formRef!: ReturnType<typeof useForm<ChartFormValues>>;
    function CaptureHarness() {
      formRef = useForm<ChartFormValues>({
        defaultValues: defaults({
          dataConfig: {
            tableName: "readings",
            dataSources: [
              { tableName: "readings", columnName: "time", role: "x" },
              { tableName: "readings", columnName: "temp", role: "y", alias: "Temp" },
            ],
          },
        }),
      });
      return (
        <FormProvider {...formRef}>
          <AutosaveStatusProvider>
            <VisualizationLayoutContent
              experimentId="exp-1"
              visualization={makeViz({ createdBy: "user-creator" })}
            >
              <div />
            </VisualizationLayoutContent>
          </AutosaveStatusProvider>
        </FormProvider>
      );
    }

    render(<CaptureHarness />);

    await user.click(screen.getByRole("button", { name: /ui\.actions\.title/ }));
    await user.click(await screen.findByText(/clearVisualization/));
    await user.click(screen.getByRole("button", { name: "workspace.detailsSidebar.clearConfirm" }));

    // Default line dataConfig has a `time`/`value` X/Y pair from a fresh tableName.
    const cleared = formRef.getValues("dataConfig");
    expect(cleared.tableName).toBe("readings");
    // Aliases are wiped — defaultDataConfig produces blank entries.
    expect(cleared.dataSources.find((d) => d.role === "y")?.alias).toBe("");
  });
});
