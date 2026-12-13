"use client";

import { Upload } from "lucide-react";

import { useTranslation } from "@repo/i18n/client";
import { Card } from "@repo/ui/components/card";

export function UploadHistoryEmpty() {
  const { t } = useTranslation("experimentData");

  return (
    <Card className="items-center justify-center gap-0 py-8">
      <div className="mb-3 flex h-16 w-16 items-center justify-center rounded-full bg-muted">
        <Upload className="h-8 w-8 text-muted-foreground" />
      </div>
      <p className="text-center text-sm text-muted-foreground">
        {t("experimentData.uploadDataModal.history.empty")}
      </p>
    </Card>
  );
}
