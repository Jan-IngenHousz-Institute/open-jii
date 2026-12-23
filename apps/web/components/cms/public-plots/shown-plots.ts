import { fillPlaceholders } from "@/lib/public-plots/fill-placeholders";
import { isPlotId } from "@/lib/public-plots/plot-data";
import type { PlotId } from "@/lib/public-plots/plot-data";

import type { PublicPlotsFieldsFragment } from "@repo/cms/lib/__generated/sdk";

import { present } from "../public-home/types";
import type { PublicFeature } from "../public-home/types";

export interface ShownPlot {
  id: PlotId;
  title: string;
  entry: PublicFeature;
}

/** The plots with a question and a chart. Each chart has one address, so it is shown once. */
export function shownPlots(
  plots: Pick<PublicPlotsFieldsFragment, "plotsCollection"> | null | undefined,
  locale: string,
): ShownPlot[] {
  const shown = new Map<PlotId, ShownPlot>();
  for (const entry of present(plots?.plotsCollection)) {
    const title = fillPlaceholders(entry.title, locale);
    if (title && isPlotId(entry.plot) && !shown.has(entry.plot)) {
      shown.set(entry.plot, { id: entry.plot, title, entry });
    }
  }
  return [...shown.values()];
}
