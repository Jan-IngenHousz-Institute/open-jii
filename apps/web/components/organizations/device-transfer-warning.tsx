"use client";

import { useDeviceExperiments } from "@/hooks/iot/useDeviceExperiments/useDeviceExperiments";
import { TriangleAlert } from "lucide-react";

import type { DeviceExperiment } from "@repo/api/domains/iot/iot.schema";
import { useTranslation } from "@repo/i18n";
import { Alert, AlertDescription } from "@repo/ui/components/alert";

interface DeviceTransferWarningProps {
  deviceId: string;
  currentOrganizationId: string | null;
}

/**
 * A deployed unit keeps the topic it was flashed with, so the experiments a move takes the
 * device out of go on receiving its data. The count covers only the experiments the caller
 * can read, because those are all the response names.
 */
export function DeviceTransferWarning({
  deviceId,
  currentOrganizationId,
}: DeviceTransferWarningProps) {
  const { t } = useTranslation();
  const { data: experiments } = useDeviceExperiments(deviceId);

  const isLeftBehind = (experiment: DeviceExperiment) =>
    currentOrganizationId !== null && experiment.organizationId === currentOrganizationId;
  const count = (experiments ?? []).filter(isLeftBehind).length;

  if (count === 0) return null;

  return (
    <Alert>
      <TriangleAlert className="h-4 w-4" aria-hidden />
      <AlertDescription className="text-xs leading-relaxed">
        {t("organizations.transfer.deviceExperimentsWarning", { count })}
      </AlertDescription>
    </Alert>
  );
}
