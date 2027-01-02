import type { PlotId } from "@/lib/public-plots/plot-data";

import { FlashChart } from "./flash-chart";
import { TomatoChart } from "./tomato-chart";
import { WeekChart } from "./week-chart";

/** The chart an editor chose for an entry, at full size. */
export function PlotChart({ plot, locale }: { plot: PlotId; locale: string }) {
  switch (plot) {
    case "barley-flash":
      return <FlashChart locale={locale} />;
    case "barley-week":
      return <WeekChart locale={locale} />;
    case "tomato-leaf-temperature":
      return <TomatoChart size="full" locale={locale} />;
  }
}
