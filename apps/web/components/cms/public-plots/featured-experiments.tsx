import { FlashChart } from "@/components/public-plots/flash-chart";
import { TomatoChart } from "@/components/public-plots/tomato-chart";
import { readFeaturedExperiments } from "@/lib/featured-experiments";
import { isPlotId } from "@/lib/public-plots/plot-data";
import Link from "next/link";

import type { PublicPlotsFieldsFragment } from "@repo/cms/lib/__generated/sdk";
import { useTranslation } from "@repo/i18n";
import { cn } from "@repo/ui/lib/utils";

import { hasImage, PublicPhoto } from "../public-home/public-photo";
import { firstParagraph } from "../public-home/public-rich-text";
import type { PublicFeature } from "../public-home/types";
import { DayPreview } from "./day-preview";

function Picture({ entry, locale }: { entry: PublicFeature; locale: string }) {
  switch (entry.plot) {
    case "barley-week":
      return <DayPreview locale={locale} className="h-full p-5" linkToPlot={false} />;
    case "barley-flash":
      return (
        <div className="px-3 [&_[role=img]]:h-80">
          <FlashChart locale={locale} />
        </div>
      );
    case "tomato-leaf-temperature":
      return (
        <div className="h-full p-4">
          <TomatoChart size="tile" locale={locale} />
        </div>
      );
    default:
      return (
        <PublicPhoto
          image={entry.image}
          alt={entry.imageAlt}
          focus={entry.imageFocus}
          sizes="(min-width: 768px) 50vw, 100vw"
        />
      );
  }
}

interface FeaturedExperimentsProps {
  collection: PublicPlotsFieldsFragment["featuredExperimentsCollection"];
  locale: string;
}

export function FeaturedExperiments({ collection, locale }: FeaturedExperimentsProps) {
  const { t } = useTranslation("publicSite");
  const experiments = readFeaturedExperiments(collection, locale);
  const count = experiments.length;
  if (!count) return null;
  const pictures = experiments.every(({ entry }) => hasImage(entry.image) || isPlotId(entry.plot));

  return (
    <section aria-labelledby="featured-experiments" className="pt-[var(--public-band)]">
      <div className={cn("public-wrap grid gap-8", count === 1 && "md:grid-cols-2")}>
        <div>
          <h2 id="featured-experiments">{t("plots.featuredExperiments")}</h2>
          <p className="mt-3">{t("plots.accountNeeded")}</p>
        </div>
        {/* Two tracks per tile let incomplete rows sit in the center. */}
        <ul
          className={cn(
            "grid auto-rows-fr gap-6",
            count > 1 && "md:grid-cols-4 md:[&>li]:col-span-2",
            (count === 3 || count >= 5) && "lg:grid-cols-6",
            (count === 3 || count === 5) && "md:max-lg:[&>li:last-child]:col-start-2",
            count === 5 && "lg:[&>li:nth-child(4)]:col-start-2",
          )}
        >
          {experiments.map(({ entry, title, href }) => {
            const description = firstParagraph(entry.text?.json, locale);
            const label = entry.link?.label?.trim();
            return (
              <li key={href} className="min-w-0">
                <Link
                  href={href}
                  prefetch={false}
                  className="bg-card border-border text-foreground hover:border-primary group flex h-full flex-col overflow-hidden rounded-lg border no-underline"
                >
                  {pictures && (
                    <div className="h-80 shrink-0 overflow-hidden">
                      <Picture entry={entry} locale={locale} />
                    </div>
                  )}
                  <div className="flex flex-1 flex-col items-start p-6 lg:p-8">
                    <h3 className="text-[1.875rem]">{title}</h3>
                    {entry.subtitle?.trim() && (
                      <p className="text-muted-foreground mt-2 text-base">{entry.subtitle}</p>
                    )}
                    {description && <p className="mb-1 mt-4">{description}</p>}
                    {label && (
                      <span className="text-primary mt-auto pt-6 font-semibold underline underline-offset-4 group-hover:decoration-2">
                        {label}
                      </span>
                    )}
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
