"use client";

import { CalibrationWizard } from "@/components/iot-devices/calibration/wizard/calibration-wizard";
import { useCalibrationDefinition } from "@/hooks/iot/useCalibrationDefinition/useCalibrationDefinition";
import { useLocale } from "@/hooks/useLocale";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";

import { useTranslation } from "@repo/i18n";
import { EmptyState } from "@repo/ui/components/empty-state";
import { Skeleton } from "@repo/ui/components/skeleton";

import { CalibrationRunChoice } from "./calibration-run-choice";
import type { CalibrationRunTarget } from "./calibration-run-choice";

/** The unit announces itself when the port opens, so nothing asks which device it is. */
export function CalibrationRunContent() {
  const { t } = useTranslation("iot");
  const locale = useLocale();
  const router = useRouter();
  const params = useParams<{ definitionId: string }>();
  const definitionId = params.definitionId;
  const [chosen, setChosen] = useState<CalibrationRunTarget | null>(null);

  const { data: definition, isLoading, isError } = useCalibrationDefinition(definitionId);

  if (isLoading) {
    return <Skeleton className="h-96 w-full" />;
  }
  if (isError || definition === undefined) {
    return <EmptyState variant="error" description={t("iot.calibration.loadError")} />;
  }

  function leave() {
    router.push(`/${locale}/platform/calibrations/${definitionId}`);
  }

  // With only a draft or only releases there is one thing to run, and it runs without asking.
  const releasedVersion = definition.latestReleasedVersion;
  const hasBoth = definition.isDraft && releasedVersion !== null;
  const target = chosen ?? (definition.isDraft ? "draft" : "released");

  if (hasBoth && chosen === null) {
    return (
      <CalibrationRunChoice
        draftVersion={definition.version}
        releasedVersion={releasedVersion}
        onChoose={setChosen}
        onCancel={leave}
      />
    );
  }

  return (
    <CalibrationWizard
      family={definition.family}
      presetDefinitionId={definitionId}
      runsDraft={target === "draft"}
      organizationId={definition.organizationId}
      onClose={leave}
    />
  );
}
