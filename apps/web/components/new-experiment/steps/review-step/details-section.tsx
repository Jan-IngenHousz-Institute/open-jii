"use client";

import { SettingsCard } from "@/components/shared/settings-card";

import type { CreateExperimentBody } from "@repo/api/domains/experiment/experiment.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { RichTextRenderer } from "@repo/ui/components/rich-text-renderer";

import { useWorkbook } from "../../../../hooks/workbook/useWorkbook/useWorkbook";
import { useOwningOrganizationLabel } from "../../../organizations/use-owning-organization-label";

interface DetailsSectionProps {
  formData: CreateExperimentBody;
  onEdit: () => void;
  className?: string;
}

export function DetailsSection({ formData, onEdit, className }: DetailsSectionProps) {
  const { t } = useTranslation();

  const { data: workbookData } = useWorkbook(formData.workbookId ?? "");

  const workbookName = formData.workbookId ? workbookData?.name : undefined;
  const organizationLabel = useOwningOrganizationLabel(formData.organizationId);

  return (
    <SettingsCard
      title={t("experiments.detailsTitle")}
      action={
        <Button type="button" onClick={onEdit} variant="link" size="sm">
          {t("common.edit")}
        </Button>
      }
      className={className}
      contentClassName="space-y-2"
    >
      <div className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
        {t("experiments.experimentName")}
      </div>
      <div className="text-base font-medium">{formData.name || "\u2014"}</div>

      {formData.description && (
        <>
          <div className="mb-2 text-xs font-medium tracking-wider text-muted-foreground uppercase">
            {t("experiments.descriptionTitle")}
          </div>
          <div className="rounded-md border p-3 text-sm">
            <RichTextRenderer content={formData.description} />
          </div>
        </>
      )}

      <div className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
        {t("newExperiment.workbook")}
      </div>
      <div className="text-base font-medium">
        {formData.workbookId ? (workbookName ?? "...") : "\u2014"}
      </div>

      {/* Who will own it: the one review row that is never blank, since leaving the
            picker alone still means the personal workspace. */}
      <div className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
        {t("organizations.picker.label")}
      </div>
      <div className="text-base font-medium">{organizationLabel ?? "..."}</div>
    </SettingsCard>
  );
}
