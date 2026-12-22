"use client";

import { useExperimentVisualizationDelete } from "@/hooks/experiment/useExperimentVisualizationDelete/useExperimentVisualizationDelete";
import { useLocale } from "@/hooks/useLocale";
import { parseApiError } from "@/util/apiError";
import { ChevronDown, Download, Eraser, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useFormContext } from "react-hook-form";

import type { ExperimentVisualization } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import type { ChartFigureSource } from "@repo/ui/components/charts/figure-export";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { toast } from "@repo/ui/hooks/use-toast";

import type { ChartFormValues } from "../../charts/chart-config";
import { getChartTypeDef } from "../../charts/chart-registry";
import { ExportFigureDialog } from "./export-figure-dialog";

export interface VisualizationSettingsMenuProps {
  experimentId: string;
  visualization: ExperimentVisualization;
  isCreator: boolean;
  figureSource: ChartFigureSource | null;
  chartName: string;
}

export function VisualizationSettingsMenu({
  experimentId,
  visualization,
  isCreator,
  figureSource,
  chartName,
}: VisualizationSettingsMenuProps) {
  const { t } = useTranslation("experimentVisualizations");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const locale = useLocale();
  const form = useFormContext<ChartFormValues>();
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [isClearOpen, setIsClearOpen] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const actionsTrigger = useRef<HTMLButtonElement>(null);

  const leaveEditor = () => {
    // The mutation can outlive the editor that started it.
    if (!actionsTrigger.current) return;
    setIsDeleteOpen(false);
    router.push(`/${locale}/platform/experiments/${experimentId}`);
  };
  const { mutate: deleteVisualization, isPending: isDeleting } = useExperimentVisualizationDelete({
    experimentId,
    onSuccess: leaveEditor,
    onNotFound: leaveEditor,
    onError: (error) => {
      if (!actionsTrigger.current) return;
      toast({
        title: t("workspace.detailsSidebar.deleteVisualization"),
        description: parseApiError(error)?.message ?? tCommon("ui.actions.error"),
        variant: "destructive",
      });
    },
  });

  const handleClear = () => {
    const def = getChartTypeDef(form.getValues("chartType"));
    const tableName = form.getValues("dataConfig.tableName");
    form.setValue("config", def.defaultConfig(), { shouldDirty: true });
    form.setValue("dataConfig", def.defaultDataConfig(tableName), { shouldDirty: true });
    setIsClearOpen(false);
  };

  const handleConfirmDelete = () => {
    deleteVisualization({ id: experimentId, visualizationId: visualization.id });
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={actionsTrigger}
            variant="outline"
            size="sm"
            aria-label={t("ui.actions.title")}
          >
            {t("ui.actions.title")}
            <ChevronDown className="ml-2 h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="w-56"
          onCloseAutoFocus={(event) => {
            if (isExportOpen) event.preventDefault();
          }}
        >
          <DropdownMenuItem disabled={!figureSource} onSelect={() => setIsExportOpen(true)}>
            <Download className="mr-2 h-4 w-4" />
            {t("workspace.exportFigure.title")}
          </DropdownMenuItem>
          {isCreator && (
            <>
              <DropdownMenuItem onClick={() => setIsClearOpen(true)}>
                <Eraser className="mr-2 h-4 w-4" />
                {t("workspace.detailsSidebar.clearVisualization")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => setIsDeleteOpen(true)}>
                <Trash2 className="mr-2 h-4 w-4" />
                {t("workspace.detailsSidebar.deleteVisualization")}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {isExportOpen && (
        <ExportFigureDialog
          source={figureSource}
          name={chartName}
          chartPath={`/${locale}/platform/experiments/${experimentId}/analysis/visualizations/${visualization.id}`}
          onClose={() => setIsExportOpen(false)}
          restoreFocus={() => actionsTrigger.current?.focus()}
        />
      )}

      <Dialog open={isCreator && isClearOpen} onOpenChange={setIsClearOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("workspace.detailsSidebar.clearVisualization")}</DialogTitle>
            <DialogDescription>{t("workspace.detailsSidebar.clearWarning")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsClearOpen(false)}>
              {tCommon("common.cancel")}
            </Button>
            <Button onClick={handleClear}>{t("workspace.detailsSidebar.clearConfirm")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={isCreator && isDeleteOpen} onOpenChange={setIsDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-destructive">
              {t("workspace.detailsSidebar.deleteVisualization")}
            </DialogTitle>
            <DialogDescription>
              {tCommon("common.confirmDelete", { name: visualization.name })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsDeleteOpen(false)}>
              {tCommon("common.cancel")}
            </Button>
            <Button variant="destructive" onClick={handleConfirmDelete} disabled={isDeleting}>
              {isDeleting
                ? tCommon("ui.actions.deleting")
                : t("workspace.detailsSidebar.deleteConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
