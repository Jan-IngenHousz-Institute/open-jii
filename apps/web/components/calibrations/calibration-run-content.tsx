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

  const {
    data: definition,
    isError,
    isFetchedAfterMount,
  } = useCalibrationDefinition(definitionId, { freshOnMount: true });

  // The copy the page before left behind may predate a release or a new draft, so what to run is
  // settled on an answer of this page's own. Once settled, nothing learned later takes the bench away.
  const isSettled = chosen !== null;
  if (isError && !isSettled) {
    return <EmptyState variant="error" description={t("iot.calibration.loadError")} />;
  }
  if (definition === undefined || (!isFetchedAfterMount && !isSettled)) {
    return <Skeleton className="h-96 w-full" />;
  }

  function leave() {
    router.push(`/${locale}/platform/calibrations/${definitionId}`);
  }

  const releasedVersion = definition.latestReleasedVersion;
  const hasBoth = definition.isDraft && releasedVersion !== null;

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

  if (chosen === null) {
    // With only a draft or only releases there is one thing to run, and it runs without asking.
    // Kept from here on, so a release while the bench measures cannot swap the procedure under it.
    setChosen(definition.isDraft ? "draft" : "released");
    return null;
  }

  return (
    <CalibrationWizard
      family={definition.family}
      presetDefinitionId={definitionId}
      runsDraft={chosen === "draft"}
      organizationId={definition.organizationId}
      onClose={leave}
    />
  );
}
