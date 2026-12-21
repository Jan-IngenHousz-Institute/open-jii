"use client";

import { SummaryListState } from "@/components/overview-table/summary-list-state";
import { useExperimentAccess } from "@/hooks/experiment/useExperimentAccess/useExperimentAccess";
import { useExperimentDashboardCreate } from "@/hooks/experiment/useExperimentDashboardCreate/useExperimentDashboardCreate";
import { useDashboardSummaries } from "@/hooks/experiment/useExperimentDashboards/useExperimentDashboards";
import { useLocale } from "@/hooks/useLocale";
import { Loader2, Plus } from "lucide-react";
import { notFound, useParams, useRouter } from "next/navigation";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

import ExperimentDashboardsHighlights from "../../../../../../components/experiment-dashboards/list/highlights/experiment-dashboards-highlights";
import ExperimentDashboardsList from "../../../../../../components/experiment-dashboards/list/table/experiment-dashboards-list";

export default function ExperimentDashboardsPage() {
  const { t } = useTranslation("experimentDashboards");
  const { id: experimentId } = useParams<{ id: string }>();
  const router = useRouter();
  const locale = useLocale();

  const { data: accessData } = useExperimentAccess(experimentId);
  const experimentData = accessData?.experiment;
  const isAdmin = accessData?.isAdmin;

  if (experimentData?.status === "archived") {
    notFound();
  }

  const summaries = useDashboardSummaries(experimentId);

  const { mutate: createDashboard, isPending: isCreating } = useExperimentDashboardCreate({
    experimentId,
    onSuccess: (created) => {
      router.push(
        `/${locale}/platform/experiments/${experimentId}/dashboards/${created.id}?edit=1`,
      );
    },
  });

  const handleCreate = () => {
    const defaultName = `${t("form.namePlaceholder")} - ${new Date().toLocaleDateString(locale, {
      month: "short",
      day: "numeric",
      year: "numeric",
    })}`;
    createDashboard({ id: experimentId, name: defaultName });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight">{t("ui.title")}</h1>
          <p className="text-muted-foreground text-sm">{t("ui.subtitle")}</p>
        </div>
        <Button onClick={handleCreate} disabled={!isAdmin || isCreating}>
          {isCreating ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Plus className="mr-2 h-4 w-4" aria-hidden />
          )}
          {t("ui.actions.create")}
        </Button>
      </div>

      <SummaryListState query={summaries}>
        <ExperimentDashboardsHighlights
          dashboards={
            summaries.data?.flatMap((board) => (board.preview ? [board.preview] : [])) ?? []
          }
          experimentId={experimentId}
          isLoading={summaries.isPending}
        />

        <ExperimentDashboardsList
          dashboards={summaries.data ?? []}
          experimentId={experimentId}
          isLoading={summaries.isPending}
        />
      </SummaryListState>
    </div>
  );
}
