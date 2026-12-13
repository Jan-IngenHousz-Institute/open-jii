"use client";

import { useTranslation } from "@repo/i18n";

export function WidgetLoading() {
  const { t } = useTranslation("experimentDashboards");
  return (
    <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
      {t("ui.messages.loading")}
    </div>
  );
}
