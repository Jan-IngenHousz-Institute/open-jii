"use client";

import { StatusBadge } from "@/components/shared/status-badge";
import type { StatusTone } from "@/components/shared/status-badge";

import type { DeviceActionOutcome } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import { useTranslation } from "@repo/i18n";

const OUTCOME_TONE: Record<DeviceActionOutcome, StatusTone> = {
  started: "archived",
  succeeded: "active",
  failed: "destructive",
};

export function FirmwareFlashOutcomeBadge({ outcome }: { outcome: DeviceActionOutcome }) {
  const { t } = useTranslation("iot");

  return (
    <StatusBadge tone={OUTCOME_TONE[outcome]}>
      {t(`iot.devices.firmware.flashes.outcome.${outcome}`)}
    </StatusBadge>
  );
}
