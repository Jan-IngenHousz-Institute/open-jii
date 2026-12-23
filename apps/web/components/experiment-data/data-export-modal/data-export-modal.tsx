"use client";

import { InsetPanel } from "@/components/shared/inset-panel";
import { Download } from "lucide-react";
import * as React from "react";
import { DocsHelpLink } from "~/components/docs-help-link";
import { useExperiment } from "~/hooks/experiment/useExperiment/useExperiment";
import { useExperimentAccess } from "~/hooks/experiment/useExperimentAccess/useExperimentAccess";
import { useInitiateExport } from "~/hooks/experiment/useInitiateExport/useInitiateExport";
import { parseApiError } from "~/util/apiError";

import type { ExperimentInitiateExportBody } from "@repo/api/domains/experiment/experiment.schema";
import { useTranslation } from "@repo/i18n/client";
import { Checkbox } from "@repo/ui/components/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { Label } from "@repo/ui/components/label";
import { toast } from "@repo/ui/hooks/use-toast";

import { ExportListStep } from "./steps/export-list-step";

interface DataExportModalProps {
  experimentId: string;
  tableName: string;
  displayName?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export type CreationStatus = "idle" | "creating" | "success";

export function DataExportModal({
  experimentId,
  tableName,
  displayName,
  open,
  onOpenChange,
}: DataExportModalProps) {
  const { t } = useTranslation("experimentData");
  const [creationStatus, setCreationStatus] = React.useState<CreationStatus>("idle");

  // Toggle inherits the experiment's stored setting. A manager can override it per export; a
  // reader only can when the experiment does not anonymize, which the API enforces as well.
  const { data: experimentData } = useExperiment(experimentId);
  const { data: accessData } = useExperimentAccess(experimentId);
  const experimentAnonymize = experimentData?.anonymizeContributors;
  const canManage = accessData?.capabilities.canManage;
  const anonymityRequired = experimentAnonymize === true && canManage === false;
  const [anonymizeOverride, setAnonymizeOverride] = React.useState<boolean | undefined>();
  const effectiveAnonymize = anonymityRequired || (anonymizeOverride ?? experimentAnonymize);
  const isToggleLocked =
    experimentAnonymize === undefined || canManage === undefined || anonymityRequired;

  React.useEffect(() => {
    if (!open) {
      const timer = setTimeout(() => {
        setCreationStatus("idle");
        setAnonymizeOverride(undefined);
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [open]);

  const { mutate: initiateExport } = useInitiateExport({
    onSuccess: () => {
      setCreationStatus("success");
      toast({ description: t("experimentData.exportModal.creationSuccess") });

      setTimeout(() => {
        setCreationStatus("idle");
      }, 2000);
    },
  });

  const handleCreateExport = (format: ExperimentInitiateExportBody["format"]) => {
    setCreationStatus("creating");
    const requestedAnonymize = anonymityRequired ? undefined : anonymizeOverride;

    initiateExport(
      {
        id: experimentId,
        tableName,
        format,
        // Omit when not overridden so backend falls back to the stored setting.
        ...(requestedAnonymize !== undefined && {
          anonymizeContributors: requestedAnonymize,
        }),
      },
      {
        onError: (error) => {
          setCreationStatus("idle");
          toast({
            description:
              parseApiError(error)?.message ?? t("experimentData.exportModal.creationError"),
            variant: "destructive",
          });
        },
      },
    );
  };

  const handleClose = () => {
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[600px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Download className="h-5 w-5" />
            {t("experimentData.exportModal.title")}
          </DialogTitle>
          <DialogDescription>
            {t("experimentData.exportModal.description", { tableName: displayName ?? tableName })}
          </DialogDescription>
          <DocsHelpLink path="/guide/data-analysis/exporting-data" className="mt-1" />
        </DialogHeader>

        <InsetPanel className="-mb-2 flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <Checkbox
              id="export-anonymize-contributors"
              checked={Boolean(effectiveAnonymize)}
              disabled={isToggleLocked}
              aria-describedby={anonymityRequired ? "export-anonymity-required" : undefined}
              onCheckedChange={(checked) => setAnonymizeOverride(checked === true)}
            />
            <Label
              htmlFor="export-anonymize-contributors"
              className="cursor-pointer text-xs font-medium"
            >
              {t("experimentData.exportModal.anonymizeContributors")}
              {!anonymityRequired &&
                anonymizeOverride !== undefined &&
                experimentAnonymize !== undefined &&
                anonymizeOverride !== experimentAnonymize && (
                  <span className="text-muted-foreground ml-1.5 font-normal">
                    ({t("experimentData.exportModal.overridingDefault")})
                  </span>
                )}
            </Label>
          </div>
          {anonymityRequired && (
            <p id="export-anonymity-required" className="text-muted-foreground pl-6 text-xs">
              {t("experimentData.exportModal.anonymityRequired")}
            </p>
          )}
        </InsetPanel>

        <ExportListStep
          experimentId={experimentId}
          tableName={tableName}
          displayName={displayName}
          onCreateExport={handleCreateExport}
          onClose={handleClose}
          creationStatus={creationStatus}
        />
      </DialogContent>
    </Dialog>
  );
}
