"use client";

import { parseApiError } from "~/util/apiError";

import { useTranslation } from "@repo/i18n/client";

export function UploadHistoryError({ error }: { error: Error }) {
  const { t } = useTranslation("experimentData");
  const message =
    parseApiError(error)?.message ?? t("experimentData.uploadDataModal.history.unknownError");

  return (
    <div className="rounded-md border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
      {t("experimentData.uploadDataModal.history.error", { message })}
    </div>
  );
}
