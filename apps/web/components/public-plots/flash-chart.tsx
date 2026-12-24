"use client";

import { flash } from "@/lib/public-plots/plot-data";
import { plotFacts } from "@/lib/public-plots/plot-facts";
import { formatNumber } from "@/lib/public-plots/plot-format";

import { useTranslation } from "@repo/i18n";
import { cn } from "@repo/ui/lib/utils";

import { linePath, percent, PlotPanel, Stretched, traceClass } from "./plot-panel";

const INSET = { left: 48, right: 10, top: 38, bottom: 50 };

const timeAt = (seconds: number) => seconds / flash.span;
const signalAt = (signal: number) => 1 - signal / 0.4;

const line = linePath(
  flash.plotted.map(([time, signal]) => ({ x: timeAt(time), y: signalAt(signal) })),
);
const flashStart = timeAt(flash.readings[flash.first][0]);
const flashEnd = timeAt(flash.readings[flash.last][0]);

/** One recorded flash on one leaf, with the flash itself shaded. */
export function FlashChart({ locale }: { locale: string }) {
  const { t } = useTranslation("publicSite");
  const facts = plotFacts(locale);
  const labelClass = "fill-primary font-semibold";

  return (
    <div className="@container">
      <div
        role="img"
        aria-label={t("flash.description", {
          recording: facts.recordingSeconds,
          steady: facts.flashSteady,
          peak: facts.flashPeak,
          seconds: facts.flashSeconds,
          percent: facts.flashYieldPercent,
        })}
        className="relative h-[clamp(320px,56cqw,440px)]"
      >
        <PlotPanel
          inset={INSET}
          title={t("flash.signalAxis")}
          ticksX={Array.from({ length: Math.ceil(flash.span) }, (_, second) => ({
            at: timeAt(second),
            label: formatNumber(second, locale),
          }))}
          ticksY={[0, 0.1, 0.2, 0.3, 0.4].map((value) => ({
            at: signalAt(value),
            label: value === 0 ? formatNumber(0, locale) : formatNumber(value, locale, 1),
          }))}
        >
          <rect
            x={percent(flashStart)}
            width={percent(flashEnd - flashStart)}
            y="0"
            height="100%"
            className="fill-brand-accent/30"
          />
          <Stretched>
            <path d={line} className={cn(traceClass, "stroke-primary")} />
          </Stretched>
          <text x="100%" y="100%" dy={42} textAnchor="end">
            {t("flash.timeAxis")}
          </text>
          <text
            x={percent(flashEnd)}
            y={percent(signalAt(flash.highest))}
            dx={8}
            className={labelClass}
          >
            {t("opening.flashLength", { seconds: facts.flashSeconds })}
          </text>
          <text
            x={percent(timeAt(0.1))}
            y={percent(signalAt(flash.steady))}
            dy={-12}
            className={labelClass}
          >
            {t("opening.steadyGlow")}
          </text>
        </PlotPanel>
      </div>
    </div>
  );
}
