"use client";

import { IntentLink } from "@/components/navigation/intent-link/intent-link";
import { useDepartureRouter } from "@/components/navigation/list-departure/list-departure";
import { WorkbookCellSummary } from "@/components/workbook/workbook-cell-summary";
import { useLocale } from "@/hooks/useLocale";
import { useWorkbookCreate } from "@/hooks/workbook/useWorkbookCreate/useWorkbookCreate";
import { orpc } from "@/lib/orpc";
import { useQueryClient } from "@tanstack/react-query";
import { GitFork, MoreHorizontal, Pencil } from "lucide-react";

import type { WorkbookListEntry } from "@repo/api/domains/workbook/workbook.schema";
import type { WorkbookListItem } from "@repo/api/domains/workbook/workbook.schema";
import type { WorkbookSort } from "@repo/api/domains/workbook/workbook.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { toast } from "@repo/ui/hooks/use-toast";
import { cn } from "@repo/ui/lib/utils";

import { ListAuthorCell } from "./list-author-cell";
import type { OverviewTableColumn } from "./overview-table";
import { overviewTableText } from "./overview-table";
import { resourceNameColumn, activityColumn, updatedColumn } from "./resource-columns";

function WorkbookActionsCell({ workbook, href }: { workbook: WorkbookListItem; href: string }) {
  const { t } = useTranslation("workbook");
  const locale = useLocale();
  const router = useDepartureRouter();
  const queryClient = useQueryClient();

  const { mutate: createWorkbook, isPending: isDuplicating } = useWorkbookCreate({
    onSuccess: (data) => router.push(`/${locale}/platform/workbooks/${data.id}`),
  });

  // List rows don't carry cells, so duplication first fetches the full workbook.
  const handleDuplicate = async () => {
    let cells;
    try {
      ({ cells } = await queryClient.fetchQuery(
        orpc.workbooks.getWorkbook.queryOptions({ input: { id: workbook.id } }),
      ));
    } catch {
      toast({ title: t("workbooks.createError"), variant: "destructive" });
      return;
    }
    createWorkbook({
      name: t("workbooks.duplicateName", { name: workbook.name }),
      description: workbook.description ?? undefined,
      cells,
      metadata: workbook.metadata,
      visibility: workbook.visibility,
      forkedFrom: workbook.id,
    });
  };

  return (
    <div
      className="flex justify-end opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 has-[[data-state=open]]:opacity-100"
      onClick={(e) => e.stopPropagation()}
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t("workbooks.actions.more")}
            className={cn(
              "data-[state=open]:bg-accent data-[state=open]:text-accent-foreground",
              overviewTableText.muted,
            )}
          >
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem asChild>
            <IntentLink href={href}>
              <Pencil className="mr-2 size-4" />
              {t("workbooks.actions.open")}
            </IntentLink>
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={isDuplicating}
            onSelect={(e) => {
              e.preventDefault();
              void handleDuplicate();
            }}
          >
            <GitFork className="mr-2 size-4" />
            {t("workbooks.actions.fork")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export function getWorkbookColumns(
  t: (key: string, options?: Record<string, unknown>) => string,
  locale: string,
): OverviewTableColumn<WorkbookListEntry, WorkbookSort[number]["field"]>[] {
  return [
    resourceNameColumn(t("workbooks.columns.name"), {
      summary: (row: WorkbookListEntry) => (
        <WorkbookCellSummary counts={row.cellTypeCounts ?? {}} className="mt-1.5" />
      ),
    }),
    {
      header: t("workbooks.columns.usedBy"),
      sortId: "usedBy",
      className: "hidden w-36 sm:table-cell",
      cell: (workbook) => {
        const usedBy = workbook.experimentCount ?? 0;
        return usedBy > 0 ? (
          <span className={cn("text-[13px]", overviewTableText.strong)}>
            {t("workbooks.usedByCount", { count: usedBy })}
          </span>
        ) : (
          <span className={cn("text-[13px]", overviewTableText.muted)}>
            {t("workbooks.notUsed")}
          </span>
        );
      },
    },
    {
      header: t("workbooks.columns.user"),
      sortId: "user",
      className: "hidden w-48 xl:table-cell beside-assistant:@max-4xl:hidden",
      cell: (workbook) => <ListAuthorCell displayName={workbook.createdByName} />,
    },
    activityColumn(t("workbooks.columns.activity"), "workbook"),
    updatedColumn(t("workbooks.columns.updated"), locale),
    {
      header: null,
      className: "w-14 px-3",
      cell: (workbook, href) => <WorkbookActionsCell workbook={workbook} href={href} />,
    },
  ];
}
