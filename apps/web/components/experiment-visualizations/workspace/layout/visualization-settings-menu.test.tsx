import { createVisualization, createSession } from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { useForm, FormProvider } from "react-hook-form";
import type { UseFormReturn } from "react-hook-form";
import { describe, expect, it, vi } from "vitest";
import { QueryProvider } from "~/providers/QueryProvider";

import { contract } from "@repo/api/contract";
import type { ExperimentVisualization } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import { useSession } from "@repo/auth/client";
import type { ChartFigureSource } from "@repo/ui/components/charts/figure-export";
import {
  PngFigureAllocationError,
  PngFigureTooLargeError,
} from "@repo/ui/components/charts/figure-export";
import { toast } from "@repo/ui/hooks/use-toast";

import { lineChartType } from "../../charts/basic/line";
import type { ChartFormValues } from "../../charts/chart-config";
import { VisualizationSettingsMenu } from "./visualization-settings-menu";

function defaults(overrides: Partial<ChartFormValues> = {}): ChartFormValues {
  return {
    name: "My Chart",
    description: "",
    chartFamily: lineChartType.family,
    chartType: lineChartType.type,
    config: lineChartType.defaultConfig(),
    dataConfig: lineChartType.defaultDataConfig(),
    ...overrides,
  };
}

function makeViz(overrides: Partial<ExperimentVisualization> = {}): ExperimentVisualization {
  return createVisualization({
    id: "viz-1",
    name: "My Chart",
    createdBy: "user-1",
    ...overrides,
  });
}

interface HarnessOpts {
  viz?: ExperimentVisualization;
  formDefaults?: ChartFormValues;
  figureSource?: ChartFigureSource;
}

function Harness({ viz = makeViz(), formDefaults = defaults(), figureSource }: HarnessOpts) {
  const form: UseFormReturn<ChartFormValues> = useForm<ChartFormValues>({
    defaultValues: formDefaults,
  });
  return (
    <FormProvider {...form}>
      <VisualizationSettingsMenu
        experimentId="exp-1"
        visualization={viz}
        isCreator
        chartName={formDefaults.name}
        figureSource={figureSource ?? null}
      />
    </FormProvider>
  );
}

describe("VisualizationSettingsMenu", () => {
  it("renders the actions dropdown trigger", () => {
    render(<Harness />);
    expect(screen.getByRole("button", { name: "ui.actions.title" })).toBeInTheDocument();
  });

  it("shows the clear + delete menu items after opening the dropdown", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "ui.actions.title" }));

    expect(
      await screen.findByText("workspace.detailsSidebar.clearVisualization"),
    ).toBeInTheDocument();
    expect(screen.getByText("workspace.detailsSidebar.deleteVisualization")).toBeInTheDocument();
  });

  it("only allows exporting after the canvas has drawn", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "ui.actions.title" }));

    const exportItem = screen.getByRole("menuitem", { name: "workspace.exportFigure.title" });
    expect(exportItem).toHaveAttribute("aria-disabled", "true");
    await user.click(exportItem);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers a DPI setting for PNG and sends the saved chart link for an SVG caption", async () => {
    const user = userEvent.setup();
    const renderFigure = vi.fn<ChartFigureSource["render"]>().mockRejectedValue(new Error());
    render(<Harness figureSource={{ render: renderFigure }} />);

    await user.click(screen.getByRole("button", { name: "ui.actions.title" }));
    await user.click(screen.getByRole("menuitem", { name: "workspace.exportFigure.title" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("radio", { name: "PNG" })).toBeChecked();
    expect(
      dialog.getByRole("combobox", { name: "workspace.exportFigure.resolution" }),
    ).toBeVisible();
    expect(dialog.getByText("workspace.exportFigure.webglPngNotice")).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "workspace.exportFigure.download" }));
    expect(renderFigure).toHaveBeenLastCalledWith({
      format: "png",
      dpi: 300,
      caption: undefined,
    });
    expect(dialog.getByRole("alert")).toBeVisible();

    await user.click(dialog.getByRole("combobox", { name: "workspace.exportFigure.resolution" }));
    const resolutions = screen.getAllByRole("option");
    expect(resolutions).toHaveLength(3);
    await user.click(resolutions[2]);
    await user.click(dialog.getByRole("button", { name: "workspace.exportFigure.download" }));
    expect(renderFigure).toHaveBeenLastCalledWith({
      format: "png",
      dpi: 600,
      caption: undefined,
    });

    await user.click(dialog.getByRole("radio", { name: "SVG" }));
    expect(dialog.queryByRole("combobox")).toBeNull();
    expect(dialog.getByText("workspace.exportFigure.webglNotice")).toBeVisible();
    await user.click(dialog.getByRole("checkbox", { name: "workspace.exportFigure.caption" }));
    await user.click(dialog.getByRole("button", { name: "workspace.exportFigure.download" }));
    const caption = {
      name: "My Chart",
      url: `${window.location.origin}/en-US/platform/experiments/exp-1/analysis/visualizations/viz-1`,
    };
    expect(renderFigure).toHaveBeenLastCalledWith({
      format: "svg",
      caption,
    });
    await user.click(dialog.getByRole("radio", { name: "PNG" }));
    await user.click(dialog.getByRole("button", { name: "workspace.exportFigure.download" }));
    expect(renderFigure).toHaveBeenLastCalledWith({
      format: "png",
      dpi: 600,
      caption,
    });
    await user.click(dialog.getByRole("button", { name: "common.cancel" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "ui.actions.title" })).toHaveFocus(),
    );
  });

  it.each([
    [new PngFigureTooLargeError(150), "workspace.exportFigure.useLowerDpi"],
    [new PngFigureTooLargeError(undefined), "workspace.exportFigure.useSvg"],
    [new PngFigureAllocationError(), "workspace.exportFigure.pngAllocationError"],
  ] as const)("shows the advice for a PNG size refusal (%s)", async (error, message) => {
    const user = userEvent.setup();
    const renderFigure = vi.fn<ChartFigureSource["render"]>().mockRejectedValue(error);
    render(<Harness figureSource={{ render: renderFigure }} />);

    await user.click(screen.getByRole("button", { name: "ui.actions.title" }));
    await user.click(screen.getByRole("menuitem", { name: "workspace.exportFigure.title" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "workspace.exportFigure.download" }));
    expect(dialog.getByRole("alert")).toHaveTextContent(message);
    await user.click(dialog.getByRole("radio", { name: "SVG" }));
    expect(dialog.queryByRole("alert")).toBeNull();
  });

  it("keeps the dialog open while exporting and closes it when the download starts", async () => {
    const user = userEvent.setup();
    const figure = Promise.withResolvers<Blob>();
    const renderFigure = vi.fn<ChartFigureSource["render"]>(() => figure.promise);
    const blob = new Blob(["png"], { type: "image/png" });
    const createObjectURL = vi.fn(() => "blob:figure-test");
    const revokeObjectURL = vi.fn();
    const downloads: string[] = [];
    const recordDownload = (event: MouseEvent) => {
      if (event.target instanceof HTMLAnchorElement && event.target.download) {
        event.preventDefault();
        downloads.push(event.target.download);
      }
    };
    vi.stubGlobal(
      "URL",
      class extends URL {
        static createObjectURL = createObjectURL;
        static revokeObjectURL = revokeObjectURL;
      },
    );
    document.addEventListener("click", recordDownload);

    try {
      render(<Harness figureSource={{ render: renderFigure }} />);
      const actions = screen.getByRole("button", { name: "ui.actions.title" });
      async function openExport() {
        await user.click(actions);
        await user.click(screen.getByRole("menuitem", { name: "workspace.exportFigure.title" }));
        return within(screen.getByRole("dialog"));
      }

      await openExport();
      await user.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

      const dialog = await openExport();
      await user.click(dialog.getByRole("button", { name: "workspace.exportFigure.download" }));
      const preparing = dialog.getByRole("button", { name: "workspace.exportFigure.downloading" });
      expect(preparing).toBeDisabled();
      expect(dialog.getByRole("button", { name: "common.cancel" })).toBeDisabled();
      expect(dialog.getByRole("radio", { name: "SVG" })).toBeDisabled();
      expect(dialog.getByRole("checkbox")).toBeDisabled();
      await user.click(preparing);
      await user.keyboard("{Escape}");
      expect(screen.getByRole("dialog")).toBeVisible();
      expect(renderFigure).toHaveBeenCalledOnce();

      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      await act(async () => {
        figure.resolve(blob);
        await figure.promise;
      });

      expect(createObjectURL).toHaveBeenCalledWith(blob);
      expect(downloads).toEqual(["My Chart.png"]);
      expect(screen.queryByRole("dialog")).toBeNull();
      await act(async () => vi.runOnlyPendingTimersAsync());
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:figure-test");
      expect(actions).toHaveFocus();
    } finally {
      vi.useRealTimers();
      document.removeEventListener("click", recordDownload);
      vi.unstubAllGlobals();
    }
  });

  it("opens the clear-confirmation dialog from the menu", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "ui.actions.title" }));
    await user.click(await screen.findByText("workspace.detailsSidebar.clearVisualization"));

    expect(await screen.findByText("workspace.detailsSidebar.clearWarning")).toBeInTheDocument();
  });

  it("resets the config and dataConfig to the chart-type defaults on confirm clear", async () => {
    const user = userEvent.setup();
    let formRef!: UseFormReturn<ChartFormValues>;
    function Capture() {
      formRef = useForm<ChartFormValues>({
        defaultValues: defaults({
          dataConfig: {
            tableName: "readings",
            dataSources: [
              { tableName: "readings", columnName: "time", role: "x" },
              { tableName: "readings", columnName: "temp", role: "y" },
            ],
          },
        }),
      });
      return (
        <FormProvider {...formRef}>
          <VisualizationSettingsMenu
            experimentId="exp-1"
            visualization={makeViz()}
            isCreator
            chartName="My Chart"
            figureSource={null}
          />
        </FormProvider>
      );
    }

    render(<Capture />);
    await user.click(screen.getByRole("button", { name: "ui.actions.title" }));
    await user.click(await screen.findByText("workspace.detailsSidebar.clearVisualization"));
    await user.click(await screen.findByText("workspace.detailsSidebar.clearConfirm"));

    const sources = formRef.getValues("dataConfig.dataSources");
    expect(sources.every((s) => !s.columnName)).toBe(true);
    // Same tableName carries over so the user doesn't lose dataset context.
    expect(formRef.getValues("dataConfig.tableName")).toBe("readings");
  });

  it("opens the delete-confirmation dialog from the menu", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "ui.actions.title" }));
    await user.click(await screen.findByText("workspace.detailsSidebar.deleteVisualization"));

    expect(await screen.findByText("common.confirmDelete")).toBeInTheDocument();
  });

  it("issues the delete request and routes back to the experiment on confirm", async () => {
    vi.mocked(useSession).mockReturnValue({
      data: createSession({ user: { id: "user-1" } }),
      isPending: false,
    } as never);
    const spy = server.mount(contract.experiments.deleteExperimentVisualization, {
      status: 204,
      body: null,
    });

    const user = userEvent.setup();
    const { router } = render(<Harness />);

    await user.click(screen.getByRole("button", { name: "ui.actions.title" }));
    await user.click(await screen.findByText("workspace.detailsSidebar.deleteVisualization"));
    await user.click(await screen.findByText("workspace.detailsSidebar.deleteConfirm"));

    await waitFor(() => expect(spy.called).toBe(true));
    expect(router.push).toHaveBeenCalledWith("/en-US/platform/experiments/exp-1");
  });

  it("closes the clear dialog when the cancel button is clicked", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "ui.actions.title" }));
    await user.click(await screen.findByText("workspace.detailsSidebar.clearVisualization"));

    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "common.cancel" }));

    await waitFor(() => {
      expect(screen.queryByText("workspace.detailsSidebar.clearWarning")).not.toBeInTheDocument();
    });
  });

  it("closes the delete dialog when the cancel button is clicked", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "ui.actions.title" }));
    await user.click(await screen.findByText("workspace.detailsSidebar.deleteVisualization"));

    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "common.cancel" }));

    await waitFor(() => {
      expect(screen.queryByText("common.confirmDelete")).not.toBeInTheDocument();
    });
  });

  it("returns without an error toast when the chart is already gone", async () => {
    server.mount(contract.experiments.deleteExperimentVisualization, { status: 404 });
    const user = userEvent.setup();
    const { router } = render(
      <QueryProvider>
        <Harness />
      </QueryProvider>,
    );
    await user.click(screen.getByRole("button", { name: "ui.actions.title" }));
    await user.click(await screen.findByText("workspace.detailsSidebar.deleteVisualization"));
    await user.click(await screen.findByText("workspace.detailsSidebar.deleteConfirm"));

    await waitFor(() => expect(router.push).toHaveBeenCalledTimes(1));
    expect(toast).not.toHaveBeenCalled();
  });

  it("toasts once when the delete request fails", async () => {
    vi.mocked(useSession).mockReturnValue({
      data: createSession({ user: { id: "user-1" } }),
      isPending: false,
    } as never);
    server.mount(contract.experiments.deleteExperimentVisualization, {
      status: 500,
      body: { message: "boom" },
    });

    const user = userEvent.setup();
    render(
      <QueryProvider>
        <Harness />
      </QueryProvider>,
    );

    await user.click(screen.getByRole("button", { name: "ui.actions.title" }));
    await user.click(await screen.findByText("workspace.detailsSidebar.deleteVisualization"));
    await user.click(await screen.findByText("workspace.detailsSidebar.deleteConfirm"));

    await waitFor(() => {
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "workspace.detailsSidebar.deleteVisualization",
          variant: "destructive",
        }),
      );
    });
    expect(toast).toHaveBeenCalledTimes(1);
  });
});
