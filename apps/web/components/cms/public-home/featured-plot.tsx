"use client";

import { PlotChart } from "@/components/public-plots/plot-chart";
import { fillLines, fillPlaceholders } from "@/lib/public-plots/fill-placeholders";
import {
  HOURLY_READINGS_FRAGMENT,
  isPlotId,
  plotExperimentHref,
} from "@/lib/public-plots/plot-data";
import type { PlotId } from "@/lib/public-plots/plot-data";
import Link from "next/link";

import { useTranslation } from "@repo/i18n";

import { PublicRichText } from "./public-rich-text";
import type { PublicFeature } from "./types";

/**
 * One plot with its answer. The entry can be the same one the Plots page shows: the links here come
 * from the data file and the site, not from the entry's own link.
 */
export function FeaturedPlot({
  plot,
  locale,
  availablePlots = [],
}: {
  plot: PublicFeature | null;
  locale: string;
  availablePlots?: readonly PlotId[];
}) {
  const { t } = useTranslation("publicSite");
  const title = fillPlaceholders(plot?.title, locale);
  if (!plot || !title || !isPlotId(plot.plot)) return null;

  const caption = fillLines(plot.caption, locale);

  return (
    <section className="py-[calc(var(--public-band)*0.7)]">
      <div className="public-wrap grid gap-x-[clamp(32px,4.5vw,72px)] gap-y-9 min-[1000px]:grid-cols-[minmax(0,1fr)_minmax(0,21rem)]">
        <div className="grid min-w-0 content-start gap-[18px] min-[1000px]:order-last min-[1000px]:pt-10">
          <h2>{title}</h2>
          {plot.text && <PublicRichText document={plot.text.json} locale={locale} />}
          <p>
            <Link href={plotExperimentHref(plot.plot, locale)}>{t("experimentLink")}</Link>
          </p>
          {availablePlots.length > 0 && (
            <p>
              <Link href={`/${locale}/plots`}>{t("seeAllPlots")}</Link>
            </p>
          )}
        </div>
        <figure className="min-w-0">
          <PlotChart plot={plot.plot} locale={locale} />
          <figcaption className="text-muted-foreground mt-2.5 grid gap-1 text-base leading-[1.4]">
            {plot.plot === "barley-week" && availablePlots.includes("barley-week") && (
              <Link
                href={`/${locale}/plots#${HOURLY_READINGS_FRAGMENT}`}
                className="justify-self-start"
              >
                {t("week.table")}
              </Link>
            )}
            {caption.map((line) => (
              <span key={line}>{line}</span>
            ))}
          </figcaption>
        </figure>
      </div>
    </section>
  );
}
