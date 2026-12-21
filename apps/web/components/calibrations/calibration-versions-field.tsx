"use client";

import { personName } from "@/components/people/person-name";
import { useCalibrationDefinitionVersions } from "@/hooks/iot/useCalibrationDefinitionVersions/useCalibrationDefinitionVersions";
import { formatDate } from "@/util/date";
import { useState } from "react";
import { firmwareRangeInWords } from "~/util/apiError";

import type {
  CalibrationDefinitionDetail,
  CalibrationDefinitionVersionSummary,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";

import { CalibrationDraftBadge } from "./calibration-draft-badge";
import { CalibrationVersionDialog } from "./calibration-version-dialog";

interface CalibrationVersionsFieldProps {
  definition: CalibrationDefinitionDetail;
}

/** The open draft first, then every released version; the ones behind the page open read-only. */
export function CalibrationVersionsField({ definition }: CalibrationVersionsFieldProps) {
  const { t } = useTranslation("iot");
  const { t: tCommon } = useTranslation("common");
  const { data: versions, isLoading, isError } = useCalibrationDefinitionVersions(definition.id);
  const [opened, setOpened] = useState<CalibrationDefinitionVersionSummary | null>(null);

  const released = versions ?? [];
  const hasRelease = released.length > 0;
  const ranges = released.map((version) =>
    t("iot.calibration.versions.rangeOf", {
      version: version.version,
      range: firmwareRangeInWords(version, t),
    }),
  );

  function handleDialogChange(open: boolean) {
    if (!open) {
      setOpened(null);
    }
  }

  function renderVersion(version: CalibrationDefinitionVersionSummary) {
    const label = t("iot.calibration.runs.definition", { version: version.version });
    // The page shows the draft or the latest release itself; anything older opens on its own.
    const isEarlier = version.version < definition.version;

    return (
      <li key={version.id} className="space-y-0.5">
        {isEarlier ? (
          <Button variant="link" className="h-auto p-0 text-sm" onClick={() => setOpened(version)}>
            {label}
          </Button>
        ) : (
          <p className="text-sm">{label}</p>
        )}
        <p className="text-muted-foreground text-xs">
          {t("iot.calibration.versions.released", {
            date: formatDate(version.createdAt),
            name: personName({ displayName: version.releasedByName }, tCommon),
          })}
        </p>
        <p className="text-muted-foreground text-xs">
          {t("iot.calibration.versions.appliesTo", { range: firmwareRangeInWords(version, t) })}
        </p>
      </li>
    );
  }

  return (
    <div className="space-y-2">
      <h4 className="text-sm font-medium">{t("iot.calibration.versions.title")}</h4>
      <ul className="space-y-2">
        {definition.isDraft && (
          <li className="text-muted-foreground flex items-center gap-2 text-sm">
            {t("iot.calibration.runs.definition", { version: definition.version })}
            <CalibrationDraftBadge isDraft />
          </li>
        )}
        {released.map(renderVersion)}
      </ul>
      {isLoading && <Skeleton className="h-10 w-full" />}
      {isError && <p className="text-muted-foreground text-xs">{t("iot.calibration.loadError")}</p>}
      {hasRelease && (
        <p className="text-muted-foreground text-xs">
          {t("iot.calibration.versions.ranges", { ranges })}
        </p>
      )}
      <CalibrationVersionDialog
        definitionId={definition.id}
        family={definition.family}
        summary={opened}
        onOpenChange={handleDialogChange}
      />
    </div>
  );
}
