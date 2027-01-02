import { tomatoDays, tomatoLeafTemperature } from "@/lib/public-plots/plot-data";
import type { PlotId } from "@/lib/public-plots/plot-data";
import { plotFacts } from "@/lib/public-plots/plot-facts";
import { formatDate, formatDay } from "@/lib/public-plots/plot-format";
import { Fragment } from "react";

import { useTranslation } from "@repo/i18n";
import { cn } from "@repo/ui/lib/utils";

const cellClass = "border-border border-b pb-2 pt-2.5";

function useRows(plot: PlotId, locale: string): [name: string, value: string][] {
  const { t } = useTranslation("publicSite");
  const facts = plotFacts(locale);

  switch (plot) {
    case "barley-flash":
      return [
        [t("plots.crop"), t("plots.barley")],
        [t("plots.instrument"), t("plots.ambit")],
        [t("plots.recording"), t("plots.oneFlash")],
        [t("plots.date"), t("plots.dateTime", { date: facts.flashDate, time: facts.flashTime })],
      ];
    case "barley-week":
      return [
        [t("plots.crop"), t("plots.barley")],
        [t("plots.instrument"), t("plots.ambit")],
        [
          t("plots.sensors"),
          t("plots.sensorsEachHour", { fewest: facts.sensorsFewest, most: facts.sensorsMost }),
        ],
        [t("plots.flashes"), facts.flashCount],
        [t("plots.dates"), t("plots.period", { from: facts.weekStart, to: facts.weekEnd })],
      ];
    case "tomato-leaf-temperature": {
      const days = tomatoDays.map(({ date }, index) =>
        index === tomatoDays.length - 1 ? formatDate(date, locale) : formatDay(date, locale),
      );
      return [
        [t("plots.crop"), t("plots.tomato")],
        [t("plots.instrument"), t("plots.multispeq")],
        [
          t("plots.plants"),
          t("plots.plantGroups", {
            watered: facts.tomatoWateredPlants,
            drought: facts.tomatoDroughtPlants,
          }),
        ],
        [t("plots.dates"), new Intl.ListFormat(locale).format(days)],
      ];
    }
  }
}

interface PlotFactsListProps {
  plot: PlotId;
  /** The editor's words on what the plot leaves open. */
  limits: string[];
  locale: string;
}

/** Where a plot comes from. All of it is read from the data files, so no editor can change it. */
export function PlotFactsList({ plot, limits, locale }: PlotFactsListProps) {
  const { t } = useTranslation("publicSite");
  const facts = plotFacts(locale);
  const source =
    plot === "tomato-leaf-temperature"
      ? `${facts.tomatoExperiment}, ${tomatoLeafTemperature.credit}`
      : facts.barleyExperiment;

  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] content-start">
      {useRows(plot, locale).map(([name, value]) => (
        <Fragment key={name}>
          <dt className={cn(cellClass, "text-muted-foreground pr-6")}>{name}</dt>
          <dd className={cellClass}>{value}</dd>
        </Fragment>
      ))}
      <dt className={cn(cellClass, "text-muted-foreground pr-6")}>{t("plots.source")}</dt>
      <dd className={cellClass}>{source}</dd>
      {limits.length > 0 && (
        <>
          <dt className="text-muted-foreground col-span-full pt-2.5">{t("plots.limits")}</dt>
          <dd className="col-span-full grid gap-2 pt-0.5">
            {limits.map((line) => (
              <span key={line}>{line}</span>
            ))}
          </dd>
        </>
      )}
    </dl>
  );
}
