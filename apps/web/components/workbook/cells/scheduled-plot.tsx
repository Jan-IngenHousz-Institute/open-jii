import { useMemo, useState } from "react";
import { PlotlyChart } from "~/components/charts/plotly-chart";
import { useIsDarkTheme } from "~/hooks/useIsDarkTheme";
import type { deviceTiming } from "~/lib/multispeq/scheduled-series";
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

import { Timeline } from "../../protocol-timeline";
import { ResizablePlot } from "./resizable-plot";

export function ScheduledPlot({
  data,
  timing,
  verified,
  hostMs,
  series,
  detailsOnly = false,
}: {
  detailsOnly?: boolean;
  data: unknown;
  timing: RunTiming;
  series?: ReturnType<typeof scheduledSeries>;
  verified: boolean;
  hostMs?: number;
}) {
  const { t } = useTranslation("iot");
  const { t: tWorkbook } = useTranslation("workbook");
  useIsDarkTheme();
  const background = readThemeColor("--card");
  const axis = { gridcolor: chartGridColor(), zeroline: false };
  const [byIndex, setByIndex] = useState(false);
  const { matched, positions, ledTrace, values, clock, unmatched, channels, plan, comparable } =
    useMemo(
      () => series ?? scheduledSeries(data, timing, verified),
      [data, timing, verified, series],
    );
  const summary = (
    <MeasuredTiming
      clock={clock}
      hostMs={hostMs}
      partial={comparable && plan.partial}
      scheduledMs={comparable ? plan.totalUs / 1000 : undefined}
    />
  );
  if (!values.length)
    return (
      <>
        {summary}
        <p className="text-muted-foreground text-xs">{tWorkbook("output.timeseriesEmpty")}</p>
      </>
    );
  const status = (
    <>
      <span>
        {values.length} · data_raw · {timing.profile}
      </span>
      {!matched && (
        <span role="status">
          {verified ? t("iot.preview.indexOnly") : t("iot.preview.unverified")}
          {unmatched > 0 && ` ${t("iot.preview.unmatched")} · ${unmatched}`}
        </span>
      )}
    </>
  );
  const timeline = comparable && plan.records.length > 0 && (
    <details>
      <summary className="cursor-pointer text-sm">{t("iot.preview.title")}</summary>
      <Timeline plan={plan} />
    </details>
  );
  // If Timeseries already shows the raw samples, keep Timing focused on
  // the measured intervals and the reason a time axis isn't available.
  if (detailsOnly)
    return (
      <div className="space-y-2 text-xs">
        {summary}
        <div className="flex flex-wrap gap-2">{status}</div>
        {timeline}
      </div>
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
    traces.push({
      type: "scatter",
      mode: "lines",
      name: "LED",
      ...ledTrace,
      yaxis: "y2",
      connectgaps: false,
      line: { width: 8, color: platformChartColor(2) },
    });
  }
  return (
    <div className="space-y-2">
      {summary}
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
        {status}
      </div>
      {timed && plan.illuminationUs > 0 && (
        <p className="text-muted-foreground text-xs">{t("iot.preview.ledHold")}</p>
      )}
      <ResizablePlot id="timing" height={384}>
        <div className="h-full">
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
                yaxis2: {
                  ...axis,
                  title: { text: "LED" },
                  domain: [0, 0.16],
                  dtick: 1,
                  anchor: "x",
                },
              }),
            }}
            config={{ responsive: true, displaylogo: false }}
          />
        </div>
      </ResizablePlot>
      {timeline}
    </div>
  );
}

export function MeasuredTiming({
  clock,
  partial,
  scheduledMs,
  hostMs,
}: {
  clock: ReturnType<typeof deviceTiming>;
  partial?: boolean;
  scheduledMs?: number;
  hostMs?: number;
}) {
  const { t } = useTranslation("iot");
  const tr = (key: string) => t("iot.preview." + key);
  const { intervals, spanMs } = clock;
  const markers = clock.markers.filter((ms) => ms !== null);
  const label = tr(partial ? "partial" : "total");
  if (!markers.length && (hostMs === undefined || scheduledMs === undefined)) return null;
  return (
    <section className="bg-card space-y-2 rounded-lg border p-3 text-xs tabular-nums">
      <div className="flex flex-wrap gap-x-6 gap-y-1">
        {scheduledMs !== undefined && (
          <span>
            {label} · <strong>{scheduledMs} ms</strong>
          </span>
        )}
        {spanMs !== undefined && (
          <span>
            {tr("deviceSpan")} · <strong>{spanMs} ms</strong>
          </span>
        )}
        {hostMs !== undefined && (
          <span>
            {tr("host")} · <strong>{Math.round(hostMs)} ms</strong>
          </span>
        )}
      </div>
      {intervals.length > 0 && (
        <div className="max-h-48 overflow-auto">
          <table className="w-full text-right">
            <thead className="bg-muted sticky top-0">
              <tr>
                <th className="p-1.5 text-left">{tr("repeat")}</th>
                <th className="p-1.5">{label}</th>
                <th className="p-1.5">{tr("measured")}</th>
              </tr>
            </thead>
            <tbody>
              {intervals.map(({ repeat, knownMs, measuredMs }) => (
                <tr className="border-b" key={repeat}>
                  <th scope="row" className="p-1.5 text-left">
                    {repeat + 1}
                  </th>
                  <td className="p-1.5">{knownMs === undefined ? "—" : knownMs + " ms"}</td>
                  <td className="p-1.5">{measuredMs} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-muted-foreground">
        {spanMs !== undefined ? tr("spanHelp") : tr("noSpan")}{" "}
        {intervals.length > 0 && tr("brackets")} {partial && tr("partialHelp")}
      </p>
      {markers.length > 0 && (
        <details>
          <summary className="cursor-pointer">{tr("markers")} · e_time (ms)</summary>
          <p className="break-all">{markers.join(" / ")}</p>
        </details>
      )}
    </section>
  );
}
