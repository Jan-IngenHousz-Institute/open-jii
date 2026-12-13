"use client";

import { useTranslation } from "@repo/i18n";

/**
 * "Last used" marker overlaid on the login method the user signed in with
 * most recently (tracked by the lastLoginMethod plugin cookie).
 */
export function LastUsedBadge() {
  const { t } = useTranslation();

  return (
    <span className="pointer-events-none absolute -top-2 -right-1 rounded-full bg-secondary px-2 py-0.5 text-[10px] font-medium text-secondary-foreground shadow-sm">
      {t("auth.lastUsed")}
    </span>
  );
}
