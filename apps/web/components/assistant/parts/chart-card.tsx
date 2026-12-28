import { getChartTypeDef } from "@/components/experiment-visualizations/charts/chart-registry";
import { withResolvedColorMode } from "@/components/experiment-visualizations/charts/colors/color-mode";
import ExperimentVisualizationRenderer from "@/components/experiment-visualizations/experiment-visualization-renderer";
import { DepartureLink } from "@/components/navigation/list-departure/departure-link";
import { useSaveChart } from "@/hooks/assistant/useSaveChart/useSaveChart";
import { canEditExperimentContent } from "@/hooks/experiment/useExperimentAccess/can-edit-experiment-content";
import { useLocale } from "@/hooks/useLocale";
import { Maximize2 } from "lucide-react";
import * as React from "react";

import type { AssistantChartPart } from "@repo/api/domains/assistant/assistant.schema";
import type { ExperimentAccess } from "@repo/api/domains/experiment/experiment.schema";
import type { ExperimentVisualization } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import {
  ChartFigureRegistration,
  useChartFigureRegistration,
} from "@repo/ui/components/charts/figure-export-context";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";

import { SourceChip } from "./source-part";

const NOT_SAVED = "1970-01-01T00:00:00.000Z";

interface ChartCardProps {
  part: AssistantChartPart;
  turnId: string;
  access: ExperimentAccess;
}

export function ChartCard({ part, turnId, access }: ChartCardProps) {
  const { t } = useTranslation("assistant");
  const [isLarge, setIsLarge] = React.useState(false);
  const { figureSource, registerFigure } = useChartFigureRegistration();
  const { experimentId, source } = part;

  // The answer names what the chart shows. How it looks is the chart type's own default.
  const chart = React.useMemo(() => {
    const { chartType, config, dataConfig } = part.chart;
    const defaults = getChartTypeDef(chartType).defaultConfig();
    const look = withResolvedColorMode(defaults, config, dataConfig);
    // Beside the plot, a legend takes a third of the panel's width.
    return { ...part.chart, config: { ...look, legendPosition: "top" } };
  }, [part.chart]);

  const visualization = React.useMemo<ExperimentVisualization>(
    () => ({
      ...chart,
      // The toolbar covers the legend at this width, and the large chart has it.
      config: { ...chart.config, showModeBar: isLarge },
      // The renderer's id for a chart that is not saved.
      id: "preview",
      description: chart.description ?? null,
      experimentId,
      createdBy: "",
      createdAt: NOT_SAVED,
      updatedAt: NOT_SAVED,
    }),
    [chart, experimentId, isLarge],
  );
  const drawing = (
    <ChartFigureRegistration.Provider value={registerFigure}>
      <ExperimentVisualizationRenderer
        visualization={visualization}
        experimentId={experimentId}
        showTitle={false}
        showDescription={false}
      />
    </ChartFigureRegistration.Provider>
  );

  return (
    <figure className="bg-card flex flex-col gap-2 rounded-lg border p-3">
      <figcaption className="flex items-start gap-2 text-sm font-medium">
        <span className="wrap-anywhere min-w-0 flex-1 pt-1">{chart.name}</span>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("chart.enlarge")}
          title={t("chart.enlarge")}
          onClick={() => setIsLarge(true)}
        >
          <Maximize2 aria-hidden />
        </Button>
      </figcaption>
      {/* Drawn in one place at a time, so its data is read and laid out once. */}
      <div className="h-72">{!isLarge && drawing}</div>
      <p className="text-muted-foreground text-xs">
        {t("chart.current")}
        <SourceChip mark={source} />
      </p>
      {canEditExperimentContent(access) && (
        <SaveChart part={part} turnId={turnId} chart={chart} isDrawn={figureSource !== null} />
      )}
      <Dialog open={isLarge} onOpenChange={setIsLarge}>
        <DialogContent
          {...(!chart.description && { "aria-describedby": undefined })}
          className="ph-no-capture flex h-[90dvh] max-w-[95vw] flex-col sm:max-w-[95vw]"
        >
          <DialogHeader>
            <DialogTitle className="wrap-anywhere pr-6 leading-snug">{chart.name}</DialogTitle>
            {chart.description && <DialogDescription>{chart.description}</DialogDescription>}
          </DialogHeader>
          <div className="min-h-0 flex-1">{drawing}</div>
        </DialogContent>
      </Dialog>
    </figure>
  );
}

interface SaveChartProps {
  part: AssistantChartPart;
  turnId: string;
  /** The chart as it is drawn. */
  chart: AssistantChartPart["chart"];
  isDrawn: boolean;
}

function SaveChart({ part, turnId, chart, isDrawn }: SaveChartProps) {
  const { t } = useTranslation("assistant");
  const locale = useLocale();
  const { saved, isSaving, save } = useSaveChart(turnId, part);

  if (saved) {
    return (
      <DepartureLink
        href={`/${locale}/platform/experiments/${part.experimentId}/analysis/visualizations/${saved.id}`}
        prefetch={false}
        className="text-primary self-start text-sm font-medium underline underline-offset-2"
      >
        {t("chart.saved")}
      </DepartureLink>
    );
  }
  if (!isDrawn) return null;
  return (
    <Button
      variant="outline"
      size="sm"
      className="self-start"
      disabled={isSaving}
      onClick={() => save(chart)}
    >
      {t("chart.save")}
    </Button>
  );
}
