"use client";

import { Upload } from "lucide-react";
import * as React from "react";

import type { ExperimentUploadSourceKind } from "@repo/api/domains/experiment/uploads/experiment-uploads.schema";
import { useTranslation } from "@repo/i18n/client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";

import { UploadCreateView } from "./upload-create-view";
import { UploadListView } from "./upload-list-view";

export interface UploadDataModalProps {
  experimentId: string;
  canManage: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type UploadView = { name: "list" } | { name: "create"; sourceKind: ExperimentUploadSourceKind };

export function UploadDataModal({
  experimentId,
  canManage,
  open,
  onOpenChange,
}: UploadDataModalProps) {
  const { t } = useTranslation("experimentData");
  const [view, setView] = React.useState<UploadView>({ name: "list" });

  const [wasOpen, setWasOpen] = React.useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setView({ name: "list" });
  }

  const isCreating = view.name === "create";

  const showList = () => setView({ name: "list" });

  const showCreate = (sourceKind: ExperimentUploadSourceKind) =>
    setView({ name: "create", sourceKind });

  const handleClose = () => onOpenChange(false);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[600px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Upload className="h-5 w-5" />
            {t("experimentData.uploadDataModal.title")}
          </DialogTitle>
          <DialogDescription>
            {isCreating
              ? t("experimentData.uploadDataModal.createDescription")
              : t("experimentData.uploadDataModal.description")}
          </DialogDescription>
        </DialogHeader>

        {view.name === "create" ? (
          <UploadCreateView
            experimentId={experimentId}
            canManage={canManage}
            sourceKind={view.sourceKind}
            onBack={showList}
            onUploaded={showList}
          />
        ) : (
          <UploadListView
            experimentId={experimentId}
            enabled={open}
            onNewUpload={showCreate}
            onClose={handleClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
