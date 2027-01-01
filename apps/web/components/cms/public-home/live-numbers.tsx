"use client";

import { ActivityChart } from "@/components/public-metrics/activity-chart";
import { CommunityLine } from "@/components/public-metrics/community-line";
import { HeroSentence } from "@/components/public-metrics/hero-sentence";
import { formatLocaleNumber } from "@/util/format-locale-number";
import { useSyncExternalStore } from "react";

import type { PublicMetricsResponse } from "@repo/api/domains/metrics/metrics.schema";
import { useTranslation } from "@repo/i18n";
import { cn } from "@repo/ui/lib/utils";

const neverChanges = () => () => undefined;

/** The platform's live figures: today's readings, thirty days of activity and who took part. */
export function LiveNumbers({
  metrics,
  locale,
}: {
  metrics: PublicMetricsResponse | null;
  locale: string;
}) {
  const { t } = useTranslation("publicMetrics");
  const isHydrated = useSyncExternalStore(
    neverChanges,
    () => true,
    () => false,
  );
  if (!metrics) return null;
  const { hero, liveness, community, activity } = metrics;
  if (!hero && !community && activity.length === 0) return null;

  const today = liveness?.measurements24h ?? 0;

  return (
    <section className="py-[calc(var(--public-band)*0.6)]">
      <div className="public-wrap grid items-end gap-x-[clamp(32px,4.5vw,72px)] gap-y-8 min-[1000px]:grid-cols-[5fr_7fr]">
        {/* The two sentences belong to the app's panel too and are larger there. */}
        <div className="grid gap-3 [&>p]:text-[1em] [&>p]:leading-normal">
          <h2 className={cn(today === 0 && "sr-only")}>
            {today > 0 ? (
              <>
                <span
                  aria-hidden="true"
                  className="bg-primary mr-[0.3em] inline-block size-[0.28em] rounded-full align-[0.16em] motion-safe:animate-pulse"
                />
                {t("indicator.active", { count: formatLocaleNumber(today, locale) })}
              </>
            ) : (
              t("title")
            )}
          </h2>
          {hero && <HeroSentence hero={hero} locale={locale} />}
          {community && <CommunityLine community={community} locale={locale} />}
          <p className="text-muted-foreground">{t("counted")}</p>
        </div>
        {activity.length > 1 && (
          // Until its buttons work the chart only holds its place, and without scripts not even that.
          // The loading state has no height of its own, so the chart's is set on whatever is there.
          // A chart out of view keeps its old size when the phone turns, so what sticks out is cut off.
          <div
            className={cn(
              "min-w-0 [&>div>:last-child]:min-h-48 [&>div>:last-child]:overflow-x-clip [@media(scripting:none)]:hidden",
              !isHydrated && "invisible",
            )}
          >
            {/* Tailwind puts sm:, which is in rem, after any px breakpoint, hence the "!". */}
            <ActivityChart data={activity} locale={locale} chartClassName="!h-48" />
          </div>
        )}
      </div>
    </section>
  );
}
