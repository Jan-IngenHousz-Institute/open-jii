"use client";

import { AutosaveIndicator } from "@/components/shared/autosave/autosave-indicator";
import { useAutosaveStatus } from "@/components/shared/autosave/autosave-status-context";
import { InlineEditableTitle } from "@/components/shared/inline-editable-title";
import { StatusBadge } from "@/components/shared/status-badge";
import { VisibilityBadge } from "@/components/visibility/visibility-badge";
import { useUpdateCalibrationDefinition } from "@/hooks/iot/useUpdateCalibrationDefinition/useUpdateCalibrationDefinition";
import { useLocale } from "@/hooks/useLocale";
import { getSensorFamilyBadgeTone, getSensorFamilyLabel } from "@/util/sensor-family";
import { SlidersHorizontal } from "lucide-react";
import { describeApiError } from "~/util/apiError";

import type { CalibrationDefinitionDetail } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n";
import { toast } from "@repo/ui/hooks/use-toast";

import { CalibrationDetailTabs } from "./calibration-detail-tabs";
import { CalibrationDraftBadge } from "./calibration-draft-badge";

interface CalibrationLayoutContentProps {
  definitionId: string;
  definition: CalibrationDefinitionDetail;
  children: React.ReactNode;
  actions?: React.ReactNode;
  /** The bench subroute is a full-page tool with its own Back action. */
  showTabs?: boolean;
}

/** The chrome a definition keeps across its routes: its name, what it is for, and saving. */
export function CalibrationLayoutContent({
  definitionId,
  definition,
  children,
  actions,
  showTabs = true,
}: CalibrationLayoutContentProps) {
  const { t } = useTranslation("iot");
  const locale = useLocale();
  const { mutateAsync: update, isPending: isUpdating } =
    useUpdateCalibrationDefinition(definitionId);
  const autosave = useAutosaveStatus();

  // Capability, not ownership: a "Can edit" grantee renames and edits here too. A release
  // closes the definition regardless, because runs from then on rely on it.
  const { canUpdate, canShare, canLeave } = definition.capabilities;
  const canEdit = canUpdate && definition.isDraft;

  // A document nothing can save has no save state, and "All changes saved" above a
  // read-only page reports on something that is not happening.
  const saveState = isUpdating ? "saving" : (autosave?.status ?? null);
  const indicatorStatus = canEdit ? saveState : null;

  const handleTitleSave = async (name: string) => {
    await update(
      { definitionId, name },
      {
        onError: (error) => {
          toast({
            title: t("iot.calibration.detail.renameError"),
            description: describeApiError(error, t, locale).text,
            variant: "destructive",
          });
        },
      },
    );
  };

  return (
    <div className="flex flex-1 flex-col gap-6">
      <div className="flex flex-col gap-2">
        <InlineEditableTitle
          name={definition.name}
          hasAccess={canEdit}
          onSave={handleTitleSave}
          isPending={isUpdating}
          icon={<SlidersHorizontal className="h-6 w-6" />}
          badges={
            <>
              <StatusBadge tone={getSensorFamilyBadgeTone(definition.family)}>
                {getSensorFamilyLabel(definition.family)}
              </StatusBadge>
              <VisibilityBadge visibility={definition.visibility} />
              <CalibrationDraftBadge isDraft={definition.isDraft} />
            </>
          }
          actions={actions}
        />
        <AutosaveIndicator status={indicatorStatus} />
      </div>

      {showTabs ? (
        <CalibrationDetailTabs definitionId={definitionId} canShare={canShare} canLeave={canLeave}>
          {children}
        </CalibrationDetailTabs>
      ) : (
        children
      )}
    </div>
  );
}
