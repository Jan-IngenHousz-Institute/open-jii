"use client";

import { LayoutGrid } from "lucide-react";

import { useTranslation } from "@repo/i18n";

export function DashboardThumbnailEmpty() {
  const { t } = useTranslation("experimentDashboards");
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-muted-foreground">
      <div className="flex h-16 w-16 items-center justify-center rounded-full bg-muted">
        <LayoutGrid className="size-7" />
      </div>
      <div className="space-y-1">
        <p className="text-sm font-medium text-foreground">{t("widget.emptyDashboard")}</p>
        <p className="text-xs text-muted-foreground">{t("widget.emptyDashboardDescription")}</p>
      </div>
    </div>
  );
}
