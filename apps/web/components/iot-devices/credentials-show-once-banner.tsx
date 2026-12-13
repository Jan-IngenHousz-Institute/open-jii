"use client";

import { AlertTriangle } from "lucide-react";

import { useTranslation } from "@repo/i18n";

/** The keys in view exist only in the current response; closing loses them. */
export function CredentialsShowOnceBanner() {
  const { t } = useTranslation("iot");

  return (
    <div className="flex items-start gap-2 rounded-md border border-status-stale-foreground/30 bg-status-stale p-3 text-sm text-status-stale-foreground">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-status-stale-foreground" aria-hidden />
      <span>{t("iot.devices.credentials.showOnceWarning")}</span>
    </div>
  );
}
