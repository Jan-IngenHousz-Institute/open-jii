"use client";

import { parseWarehouseTimestamp } from "@/util/date";
import { formatLocaleNumber } from "@/util/format-locale-number";

import { useTranslation } from "@repo/i18n";
import { useIsHydrated } from "@repo/ui/hooks/use-is-hydrated";

interface ActivityIndicatorProps {
  measurements24h: number;
  lastMeasurementAt: string | null;
  locale: string;
}

/** The rolling 24h count. The recency line appears only when there is silence to report. */
export function ActivityIndicator({
  measurements24h,
  lastMeasurementAt,
  locale,
}: ActivityIndicatorProps) {
  const { t } = useTranslation("publicMetrics");

  // Rendered after hydration: the quiet-state copy depends on the wall clock and
  // would otherwise mismatch between server and client render.
  const isHydrated = useIsHydrated();
  const lastMeasurement =
    !isHydrated || measurements24h > 0 || lastMeasurementAt === null
      ? null
      : parseWarehouseTimestamp(lastMeasurementAt);
  const quietSince =
    lastMeasurement === null
      ? null
      : new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(lastMeasurement);

  if (measurements24h === 0 && quietSince === null) {
    return null;
  }

  const label =
    measurements24h > 0
      ? t("indicator.active", { count: formatLocaleNumber(measurements24h, locale) })
      : t("indicator.quiet", { date: quietSince });

  return (
    <span className="inline-flex items-center gap-2 rounded-full bg-secondary px-3 py-1 text-sm text-secondary-foreground">
      <span className="inline-block h-2 w-2 rounded-full bg-status-active-foreground motion-safe:animate-pulse" />
      {label}
    </span>
  );
}
