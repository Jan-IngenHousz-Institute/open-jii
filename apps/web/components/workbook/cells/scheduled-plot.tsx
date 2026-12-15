import { useMemo, useState } from "react";
import { PlotlyChart } from "~/components/charts/plotly-chart";
import { useIsDarkTheme } from "~/hooks/useIsDarkTheme";
import { scheduledSeries } from "~/lib/multispeq/scheduled-series";

import type { RunTiming } from "@repo/api/domains/workbook/workbook-cells.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import type { PlotData } from "@repo/ui/components/charts/types";
import {
  chartGridColor,
  platformChartColor,
  readThemeColor,
} from "@repo/ui/components/charts/utils";

import { Timeline } from "../../protocol-inspector";

export function ScheduledPlot({
  data,
  timing,
  verified,
}: {
  data: unknown;
  timing: RunTiming;
  verified: boolean;
}) {
  const { t } = useTranslation("iot");
  useIsDarkTheme();
  const background = readThemeColor("--card");
  const axis = { gridcolor: chartGridColor(), zeroline: false };
  const [byIndex, setByIndex] = useState(false);
  const { matched, positions, values, markers, unmatched, channels, plan } = useMemo(
    () => scheduledSeries(data, timing, verified),
    [data, timing, verified],
  );
  const timed = matched && !byIndex;
  const title = timed ? t("iot.preview.inferred") + " (ms)" : t("iot.preview.index");
  const traces: Partial<PlotData>[] = [
    {
      type: "scatter",
      mode: "markers",
      name: "data_raw",
      x: timed ? positions : values.map((_, i) => i + 1),
      y: values,
      text: timed ? channels : undefined,
      marker: { color: platformChartColor(0), size: 7 },
    },
  ];
  if (timed) {
    const x: number[] = [],
      y: number[] = [];
    for (const s of plan.steps) {
      if (s.startUs === null || !s.lights.length) continue;
      for (const led of s.lights) {
        if (led <= 0) continue;
        x.push(s.startUs / 1000, (s.startUs + s.durationUs) / 1000, NaN);
        y.push(led, led, NaN);
      }
    }
    traces.push({
      type: "scatter",
      mode: "lines",
      name: "LED",
      x,
      y,
      yaxis: "y2",
      connectgaps: false,
      line: { width: 8, color: platformChartColor(2) },
    });
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Button
          size="sm"
          variant={timed ? "default" : "outline"}
          aria-pressed={timed}
          disabled={!matched}
          onClick={() => setByIndex(false)}
        >
          {t("iot.preview.inferred")}
        </Button>
        <Button
          size="sm"
          aria-pressed={!timed}
          variant={!timed ? "default" : "outline"}
          onClick={() => setByIndex(true)}
        >
          {t("iot.preview.index")}
        </Button>
        <span>
          {values.length} · data_raw · {timing.profile}
        </span>
        {!matched && (
          <span role="status">
            {verified ? t("iot.preview.indexOnly") : t("iot.preview.unverified")}
            {unmatched > 0 && ` ${t("iot.preview.unmatched")} · ${unmatched}`}
          </span>
        )}
      </div>
      <div className="h-96">
        <PlotlyChart
          data={traces}
          layout={{
            autosize: true,
            paper_bgcolor: background,
            plot_bgcolor: background,
            font: { color: readThemeColor("--foreground") },
            showlegend: false,
            margin: { l: 60, t: 16, r: 25, b: 54 },
            xaxis: {
              ...axis,
              anchor: timed ? "y2" : "y",
              automargin: true,
              title: { text: title, standoff: 14 },
              range: timed ? [0, plan.totalUs / 1000] : undefined,
            },
            yaxis: { ...axis, title: { text: "data_raw" }, domain: timed ? [0.26, 1] : [0, 1] },
            // Plotly enumerates axis keys and reads their anchors, even for undefined values.
            ...(timed && {
              yaxis2: { ...axis, title: { text: "LED" }, domain: [0, 0.16], dtick: 1, anchor: "x" },
            }),
          }}
          config={{ responsive: true, displaylogo: false }}
        />
      </div>
      {markers.some((m) => m !== null) && (
        <p className="break-all text-xs">
          {t("iot.preview.markers")} · e_time · {markers.map((m) => m ?? "—").join(" / ")}
        </p>
      )}
      {matched && (
        <details>
          <summary className="cursor-pointer text-sm">{t("iot.preview.title")}</summary>
          <Timeline plan={plan} />
        </details>
      )}
    </div>
  );
}
