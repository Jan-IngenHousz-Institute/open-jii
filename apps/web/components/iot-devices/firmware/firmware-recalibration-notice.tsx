"use client";

import { useIsCalibrationEnabled } from "@/components/calibrations/calibration-flag-context";
import { RecalibrationBadge } from "@/components/iot-devices/calibration/recalibration-badge";
import { RecalibrationReason } from "@/components/iot-devices/calibration/recalibration-reason";
import { RecalibrationWarning } from "@/components/iot-devices/calibration/recalibration-warning";
import { IntentLink } from "@/components/navigation/intent-link/intent-link";
import { useDeviceRecalibration } from "@/hooks/iot/useDeviceRecalibration/useDeviceRecalibration";
import { useLocale } from "@/hooks/useLocale";

import type { OutdatedCalibrationBlock } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { allowsDeviceAction } from "@repo/api/domains/iot/device-actions";
import type { IotDeviceDetail } from "@repo/api/domains/iot/iot.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

/** The calibrations the device's firmware has left behind, as its Calibration tab marks them. */
export function FirmwareRecalibrationNotice({ device }: { device: IotDeviceDetail }) {
  const { t } = useTranslation("iot");
  const locale = useLocale();
  const isCalibrationEnabled = useIsCalibrationEnabled();
  const recalibration = useDeviceRecalibration(device.id, device.deviceType, {
    enabled: isCalibrationEnabled,
  });

  const mayCalibrate = allowsDeviceAction(device.capabilities, "calibrate");

  if (recalibration?.kind === "unread") {
    return <RecalibrationWarning text={t("iot.calibration.recalibration.unread")} />;
  }
  if (recalibration === null || recalibration.blocks.length === 0) {
    return null;
  }

  const { firmware, blocks } = recalibration;

  function renderBlock(block: OutdatedCalibrationBlock) {
    return (
      <li key={block.name} className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground text-xs font-medium uppercase tracking-wide">
            {block.name}
          </span>
          <RecalibrationBadge />
        </div>
        <RecalibrationReason block={block} firmware={firmware} />
      </li>
    );
  }

  return (
    <div className="space-y-3">
      <ul className="space-y-3">{blocks.map(renderBlock)}</ul>
      {mayCalibrate && (
        <Button asChild variant="outline" size="sm">
          <IntentLink href={`/${locale}/platform/devices/${device.id}/calibration`}>
            {t("iot.calibration.recalibration.openCalibration")}
          </IntentLink>
        </Button>
      )}
    </div>
  );
}
