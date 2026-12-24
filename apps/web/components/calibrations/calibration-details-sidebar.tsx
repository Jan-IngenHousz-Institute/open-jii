"use client";

import { formatDurationShort } from "@/components/iot-devices/monitoring/format-duration";
import { OwningOrganizationField } from "@/components/organizations/owning-organization-field";
import { DetailsSidebarCard } from "@/components/shared/details-sidebar-card";
import { ResourcePublishControl } from "@/components/visibility/resource-publish-control";
import { useUpdateCalibrationDefinition } from "@/hooks/iot/useUpdateCalibrationDefinition/useUpdateCalibrationDefinition";
import { useLocale } from "@/hooks/useLocale";
import { formatDate } from "@/util/date";
import { useId, useState } from "react";
import { describeApiError } from "~/util/apiError";
import { getSensorFamilyLabel } from "~/util/sensor-family";

import type {
  CalibrationDefinitionDetail,
  CalibrationFamily,
  UpdateCalibrationDefinitionBody,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import {
  isFirmwareRangeOrdered,
  zCalibrationFamily,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";
import { toast } from "@repo/ui/hooks/use-toast";

import { CalibrationVersionsField } from "./calibration-versions-field";
import { phaseSummary } from "./procedure-summary";

/** Families disagree on shape: "1.03" and "1.1.3" are both whole versions. */
const FIRMWARE_PATTERN = /^\d+(\.\d+){1,2}$/;

interface CalibrationDetailsSidebarProps {
  definitionId: string;
  definition: CalibrationDefinitionDetail;
}

/** The family decides which devices, instruments and coefficients the rest is checked against. */
export function CalibrationDetailsSidebar({
  definitionId,
  definition,
}: CalibrationDetailsSidebarProps) {
  const { t } = useTranslation("iot");
  const { t: tCommon } = useTranslation("common");
  const locale = useLocale();
  const { mutateAsync: update, isPending: isUpdating } =
    useUpdateCalibrationDefinition(definitionId);

  const familyId = useId();
  const firmwareId = useId();
  const newestId = useId();
  const [firmware, setFirmware] = useState(definition.minFirmwareVersion ?? "");
  const [newest, setNewest] = useState(definition.maxFirmwareVersion ?? "");

  // Capability, not ownership: publishing is manage, moving it out is transfer.
  const { canUpdate, canManage, canTransfer } = definition.capabilities;
  // A release closes the definition to every edit the server takes, these fields included.
  const canEdit = canUpdate && definition.isDraft;
  const isFamilyFixed = definition.latestReleasedVersion !== null;
  const isFirmwareMalformed = firmware !== "" && !FIRMWARE_PATTERN.test(firmware);
  const isNewestMalformed = newest !== "" && !FIRMWARE_PATTERN.test(newest);
  const range = {
    minFirmwareVersion: firmware === "" ? null : firmware,
    maxFirmwareVersion: newest === "" ? null : newest,
  };
  const isRangeInverted =
    !isFirmwareMalformed && !isNewestMalformed && !isFirmwareRangeOrdered(range);
  const isNewestRefused = isNewestMalformed || isRangeInverted;
  const isFirmwareEdited =
    !isFirmwareMalformed && range.minFirmwareVersion !== definition.minFirmwareVersion;
  const isNewestEdited =
    !isNewestMalformed && range.maxFirmwareVersion !== definition.maxFirmwareVersion;

  const capture = phaseSummary(definition.captureProcedure, "steps");
  const verify = phaseSummary(definition.captureProcedure, "verify");
  const waitMs = capture.waitMs + verify.waitMs;
  const hasOperatorSteps = capture.stops + verify.stops > 0;

  async function save(changes: UpdateCalibrationDefinitionBody): Promise<boolean> {
    try {
      await update({ definitionId, ...changes });
      toast({ description: t("iot.calibration.sidebar.saved") });
      return true;
    } catch (error) {
      toast({
        title: t("iot.calibration.sidebar.saveError"),
        description: describeApiError(error, t, locale).text,
        variant: "destructive",
      });
      return false;
    }
  }

  function handleFamilyChange(value: string) {
    // Parsed, not cast: the select lists the families a calibration can name.
    void save({ family: zCalibrationFamily.parse(value) });
  }

  // An end that crosses the other waits for it, so one save may carry both.
  async function handleRangeBlur() {
    if (isRangeInverted || (!isFirmwareEdited && !isNewestEdited)) {
      return;
    }

    const isSaved = await save({
      ...(isFirmwareEdited && { minFirmwareVersion: range.minFirmwareVersion }),
      ...(isNewestEdited && { maxFirmwareVersion: range.maxFirmwareVersion }),
    });
    if (isSaved) {
      return;
    }

    // A refused value goes back to the saved one, or every later blur would send it again.
    if (isFirmwareEdited) setFirmware(definition.minFirmwareVersion ?? "");
    if (isNewestEdited) setNewest(definition.maxFirmwareVersion ?? "");
  }

  function newestHint(): string {
    if (isNewestMalformed) return t("iot.calibration.sidebar.firmwareInvalid");
    if (isRangeInverted) {
      return t("iot.calibration.sidebar.newestBelowMinimum", { minimum: firmware });
    }
    return t("iot.calibration.sidebar.newestFirmwareHint");
  }

  function renderFamilyOption(family: CalibrationFamily) {
    return (
      <SelectItem key={family} value={family}>
        {getSensorFamilyLabel(family)}
      </SelectItem>
    );
  }

  return (
    <DetailsSidebarCard
      title={t("iot.calibration.sidebar.title")}
      collapsedSummary={`${tCommon("common.updated")} ${formatDate(definition.updatedAt)}, ${t("iot.calibration.sidebar.id")} ${definition.id.slice(0, 8)}...`}
    >
      <div className="space-y-1">
        <h4 className="text-sm font-medium">{t("iot.calibration.sidebar.id")}</h4>
        <p className="text-muted-foreground font-mono text-sm">{definition.id}</p>
      </div>

      <CalibrationVersionsField definition={definition} />

      <div className="space-y-1">
        <Label htmlFor={familyId}>{t("iot.calibration.sidebar.family")}</Label>
        {canEdit && !isFamilyFixed ? (
          <Select
            value={definition.family}
            onValueChange={handleFamilyChange}
            disabled={isUpdating}
          >
            <SelectTrigger id={familyId} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>{zCalibrationFamily.options.map(renderFamilyOption)}</SelectContent>
          </Select>
        ) : (
          <p className="text-muted-foreground text-sm">{getSensorFamilyLabel(definition.family)}</p>
        )}
        <p className="text-muted-foreground text-xs">
          {isFamilyFixed
            ? t("iot.calibration.sidebar.familyFixedHint")
            : t("iot.calibration.sidebar.familyHint")}
        </p>
      </div>

      <div className="space-y-1">
        <Label htmlFor={firmwareId}>{t("iot.calibration.sidebar.firmware")}</Label>
        {canEdit ? (
          <Input
            id={firmwareId}
            value={firmware}
            onChange={(event) => setFirmware(event.target.value)}
            onBlur={() => void handleRangeBlur()}
            disabled={isUpdating}
            placeholder={t("iot.calibration.sidebar.firmwarePlaceholder")}
            aria-invalid={isFirmwareMalformed}
            className="font-mono"
          />
        ) : (
          <p className="text-muted-foreground font-mono text-sm">
            {definition.minFirmwareVersion ?? t("iot.calibration.sidebar.firmwarePlaceholder")}
          </p>
        )}
        <p
          className={
            isFirmwareMalformed ? "text-destructive text-xs" : "text-muted-foreground text-xs"
          }
        >
          {isFirmwareMalformed
            ? t("iot.calibration.sidebar.firmwareInvalid")
            : t("iot.calibration.sidebar.firmwareHint")}
        </p>
      </div>

      <div className="space-y-1">
        <Label htmlFor={newestId}>{t("iot.calibration.sidebar.newestFirmware")}</Label>
        {canEdit ? (
          <Input
            id={newestId}
            value={newest}
            onChange={(event) => setNewest(event.target.value)}
            onBlur={() => void handleRangeBlur()}
            disabled={isUpdating}
            placeholder={t("iot.calibration.sidebar.firmwarePlaceholder")}
            aria-invalid={isNewestRefused}
            className="font-mono"
          />
        ) : (
          <p className="text-muted-foreground font-mono text-sm">
            {definition.maxFirmwareVersion ?? t("iot.calibration.sidebar.firmwarePlaceholder")}
          </p>
        )}
        <p
          className={isNewestRefused ? "text-destructive text-xs" : "text-muted-foreground text-xs"}
        >
          {newestHint()}
        </p>
      </div>

      <div className="space-y-1">
        <h4 className="text-sm font-medium">{t("iot.calibration.sidebar.waiting")}</h4>
        <p className="text-muted-foreground text-sm">
          {t(
            hasOperatorSteps
              ? "iot.calibration.sidebar.waitingValueOperator"
              : "iot.calibration.sidebar.waitingValue",
            { duration: formatDurationShort(waitMs / 1000) },
          )}
        </p>
      </div>

      <div className="space-y-1">
        <h4 className="text-sm font-medium">{tCommon("common.updated")}</h4>
        <p className="text-muted-foreground text-sm">{formatDate(definition.updatedAt)}</p>
      </div>

      <div className="space-y-1">
        <h4 className="text-sm font-medium">{tCommon("common.created")}</h4>
        <p className="text-muted-foreground text-sm">{formatDate(definition.createdAt)}</p>
      </div>

      <OwningOrganizationField
        resourceType="calibration_definition"
        resourceId={definitionId}
        organizationId={definition.organizationId}
        organizationName={definition.organizationName}
        canTransfer={canTransfer}
      />

      {/* Visibility and the one-way publish action. A method other labs can copy is the
          point of writing one down. */}
      <ResourcePublishControl
        resourceType="calibration_definition"
        resourceId={definitionId}
        visibility={definition.visibility}
        canManage={canManage}
      />
    </DetailsSidebarCard>
  );
}
