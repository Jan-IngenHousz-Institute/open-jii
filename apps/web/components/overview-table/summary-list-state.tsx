"use client";

import type { UseQueryResult } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { EmptyState } from "@repo/ui/components/empty-state";

interface SummaryListStateProps {
  query: Pick<UseQueryResult<unknown[], unknown>, "data" | "isError" | "isFetching" | "refetch">;
  children: ReactNode;
}

export function SummaryListState({ query, children }: SummaryListStateProps) {
  const { t } = useTranslation("common");

  // A failed first load has no page count yet. Only a complete list can
  // correct the page in the URL. Keep cached rows visible on refresh errors.
  return (
    <>
      {query.isError && (
        <EmptyState
          role="alert"
          size="inline"
          variant="error"
          description={t("errors.listLoadFailed")}
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              {t("errors.tryAgain")}
            </Button>
          }
        />
      )}
      {(!query.isError || query.data !== undefined) && children}
    </>
  );
}
