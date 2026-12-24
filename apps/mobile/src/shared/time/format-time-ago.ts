import type { TFunction } from "i18next";

/** Hermes has no `Intl.RelativeTimeFormat`, so the words come from the translations. */
export function formatTimeAgo(isoString: string, t: TFunction): string {
  const minutes = Math.floor((Date.now() - new Date(isoString).getTime()) / 60_000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (days > 0) return t("common:timeAgo.days", { count: days });
  if (hours > 0) return t("common:timeAgo.hours", { count: hours });
  if (minutes > 0) return t("common:timeAgo.minutes", { count: minutes });
  return t("common:timeAgo.now");
}
