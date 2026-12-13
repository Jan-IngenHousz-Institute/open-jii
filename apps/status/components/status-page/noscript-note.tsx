"use client";

import { useTranslation } from "@repo/i18n/client";

export function NoscriptNote() {
  const { t } = useTranslation("status");

  return (
    <noscript>
      <p className="bg-status-stale px-4 py-3 text-center font-medium text-status-stale-foreground">
        {t("noscript")}
      </p>
    </noscript>
  );
}
