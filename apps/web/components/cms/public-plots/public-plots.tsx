"use client";

import { HourlyReadings } from "@/components/public-plots/hourly-readings";
import { PlotChart } from "@/components/public-plots/plot-chart";
import { openingName, OpensIntoPage } from "@/components/public-site/page-transition";
import { fillLines, fillPlaceholders } from "@/lib/public-plots/fill-placeholders";
import { PLOT_FRAGMENT, plotExperimentHref } from "@/lib/public-plots/plot-data";
import { useContentfulLiveUpdates } from "@contentful/live-preview/react";
import Link from "next/link";

import type { PublicPlotsFieldsFragment } from "@repo/cms/lib/__generated/sdk";
import { useTranslation } from "@repo/i18n";
import { GoldLink } from "@repo/ui/components/public-site/gold-link";

import { ButtonLink } from "../public-home/button-link";
import { PublicRichText } from "../public-home/public-rich-text";
import { PublicNextStep } from "../public-next-step";
import { CopyPlotLink } from "./copy-plot-link";
import { FeaturedExperiments } from "./featured-experiments";
import { PlotFactsList } from "./plot-facts-list";
import { PlotsOpening } from "./plots-opening";
import { shownPlots } from "./shown-plots";
import type { ShownPlot } from "./shown-plots";

function PlotEntry({ plot: { id, title, entry }, locale }: { plot: ShownPlot; locale: string }) {
  const { t } = useTranslation("publicSite");
  const fragment = PLOT_FRAGMENT[id];
  const caption = fillLines(entry.caption, locale);

  return (
    <li className="py-[calc(var(--public-band)*0.6)]">
      <article aria-labelledby={fragment} className="public-wrap grid gap-[34px]">
        <div className="grid gap-3.5">
          <h2 id={fragment} className="scroll-mt-8">
            {title}
          </h2>
          {entry.text && (
            <div className="grid gap-3.5 text-[1.3125rem] leading-[1.42]">
              <PublicRichText document={entry.text.json} locale={locale} />
            </div>
          )}
          <div className="flex flex-wrap gap-x-6 gap-y-1 [&>*]:py-1.5">
            <CopyPlotLink fragment={fragment} />
            <Link href={plotExperimentHref(id, locale)} prefetch={false}>
              {t("experimentLink")}
            </Link>
            <ButtonLink button={entry.link} locale={locale} />
          </div>
        </div>
        <div className="grid gap-x-[clamp(32px,5vw,72px)] gap-y-[34px] min-[900px]:grid-cols-[8fr_4fr]">
          <figure className="min-w-0 self-start">
            <OpensIntoPage name={openingName.plot(id)}>
              <div className="border-border bg-card border px-4 pb-3 pt-[18px]">
                <PlotChart plot={id} locale={locale} />
              </div>
            </OpensIntoPage>
            {caption.length > 0 && (
              <figcaption className="text-muted-foreground mt-3 grid gap-1 text-base leading-[1.4]">
                {caption.map((line) => (
                  <span key={line}>{line}</span>
                ))}
              </figcaption>
            )}
          </figure>
          <PlotFactsList plot={id} limits={fillLines(entry.limits, locale)} locale={locale} />
        </div>
        {id === "barley-week" && <HourlyReadings locale={locale} />}
      </article>
    </li>
  );
}

interface PublicPlotsProps {
  plots: PublicPlotsFieldsFragment;
  locale: string;
  /** Follows the editor's typing in Contentful's preview. */
  preview?: boolean;
}

/** The Plots page between its header and footer. */
export function PublicPlots({ plots: plotsData, locale, preview = false }: PublicPlotsProps) {
  const { t } = useTranslation("publicSite");
  const { t: navigation } = useTranslation("publicNavigation");
  const plots = useContentfulLiveUpdates(plotsData, { skip: !preview, locale });
  const shown = shownPlots(plots, locale);

  return (
    <>
      <PlotsOpening
        title={fillPlaceholders(plots.plotsTitle, locale) || t("plots.title")}
        intro={fillPlaceholders(plots.plotsIntro, locale)}
        photo={plots.plotsImage}
        photoAlt={plots.plotsImageAlt}
        hasWeekPlot={shown.some(({ id }) => id === "barley-week")}
        locale={locale}
      />
      <ul>
        {shown.map((plot) => (
          <PlotEntry key={plot.id} plot={plot} locale={locale} />
        ))}
      </ul>
      <FeaturedExperiments collection={plots.featuredExperimentsCollection} locale={locale} />
      <PublicNextStep title={t("plots.plotYourOwn")}>
        <GoldLink href={`/${locale}/login`} className="focus-visible:outline-ring">
          {navigation("header.signUp")}
        </GoldLink>
      </PublicNextStep>
    </>
  );
}
