import { useCallback } from "react";

import { zMissingWorkbookSource } from "@repo/api/domains/workbook/workbook-version.schema";
import { getOpenAPIError } from "@repo/api/shared/openapi-error";
import { useTranslation } from "@repo/i18n/client";

export function useWorkbookSourceMessage() {
  const { t } = useTranslation("workbook");
  return useCallback(
    (error: unknown) => {
      const failure = getOpenAPIError(error);
      if (
        failure?.status !== 409 ||
        !("code" in failure) ||
        failure.code !== "missing_workbook_source" ||
        !("data" in failure)
      )
        return;
      const source = zMissingWorkbookSource.safeParse(failure.data);
      if (!source.success) return;
      return t(
        source.data.kind === "macro" ? "workbooks.missingMacro" : "workbooks.missingProtocol",
        { cell: source.data.cellNumber },
      );
    },
    [t],
  );
}
