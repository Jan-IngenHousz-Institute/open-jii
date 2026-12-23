import { linePath, PlotPanel, Stretched, traceClass } from "@/components/public-plots/plot-panel";
import { PLOT_FRAGMENT, week } from "@/lib/public-plots/plot-data";
import { plotFacts } from "@/lib/public-plots/plot-facts";
import { formatNumber, formatTime } from "@/lib/public-plots/plot-format";

import { useTranslation } from "@repo/i18n";
import { cn } from "@repo/ui/lib/utils";

const INSET = { left: 32, right: 16, top: 9, bottom: 26 };

/** The day of the recorded flash, out of the eight-day plot. */
const day = week.hours[week.flashHour].time.slice(0, 10);
const hours = week.hours.filter(({ time }) => time.startsWith(day));
const hourAt = (index: number) => index / (hours.length - 1);
const yieldAt = (psiiYield: number) => (0.8 - psiiYield) / 0.4;
const trace = linePath(
  hours.map(({ psiiYield }, index) => ({ x: hourAt(index), y: yieldAt(psiiYield) })),
);

/** Omit the plot link inside an experiment tile, which is already one link. */
export function DayPreview({
  locale,
  className,
  linkToPlot = true,
}: {
  locale: string;
  className?: string;
  linkToPlot?: boolean;
}) {
  const { t } = useTranslation("publicSite");
  const { flashDate: date, weekDays } = plotFacts(locale);

  return (
    <figure className={cn("bg-card text-card-foreground flex flex-col gap-2", className)}>
      <p className="text-[clamp(1.25rem,1.8vw,2rem)] font-semibold leading-[1.04] tracking-tight">
        {t("plots.dayTitle")}
      </p>
      <div
        role="img"
        aria-label={t("plots.dayDescription", { date })}
        className="relative min-h-24 flex-1"
      >
        <PlotPanel
          inset={INSET}
          ticksX={hours.flatMap(({ time }, index) =>
            index % 4 === 0 ? [{ at: hourAt(index), label: formatTime(time) }] : [],
          )}
          ticksY={[0.4, 0.6, 0.8].map((value) => ({
            at: yieldAt(value),
            label: formatNumber(value, locale, 1),
          }))}
        >
          <Stretched>
            <path d={trace} className={cn(traceClass, "stroke-primary")} />
          </Stretched>
        </PlotPanel>
      </div>
      <figcaption className="flex flex-wrap justify-between gap-x-3 text-base">
        <span className="text-muted-foreground">{date}</span>
        {/* Its area covers the card, so that the whole card is the link. */}
        {linkToPlot && (
          <a
            href={`#${PLOT_FRAGMENT["barley-week"]}`}
            className="text-primary font-semibold after:absolute after:inset-0"
          >
            {t("plots.allDays", { days: weekDays })}
          </a>
        )}
      </figcaption>
    </figure>
  );
}
