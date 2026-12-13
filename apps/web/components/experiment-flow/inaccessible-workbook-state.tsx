"use client";

import { Lock } from "lucide-react";

import { useTranslation } from "@repo/i18n/client";

/**
 * Shown when an experiment has a workbook attached that the caller cannot read.
 * Visibility is per resource, so being added to the experiment grants nothing on
 * its workbook — without this the design tab renders an empty card and empty tab
 * strip with no reason given. The workbook's name is deliberately absent.
 */
export function InaccessibleWorkbookState() {
  const { t } = useTranslation("experiments");

  return (
    <div className="space-y-8">
      <div>
        <h4 className="text-lg font-medium">{t("flow.title")}</h4>
        <p className="text-sm text-muted-foreground">{t("flow.description")}</p>
      </div>

      <div className="flex flex-col items-center justify-center rounded-lg border border-dashed py-16">
        <Lock className="mb-4 h-12 w-12 text-muted-foreground" />
        <p className="mb-1 text-sm font-medium text-muted-foreground">
          {t("flow.workbookNotShared")}
        </p>
        <p className="max-w-md text-center text-xs text-muted-foreground">
          {t("flow.workbookNotSharedHint")}
        </p>
      </div>
    </div>
  );
}
