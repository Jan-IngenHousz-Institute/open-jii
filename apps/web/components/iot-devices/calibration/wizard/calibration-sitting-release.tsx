"use client";

import { FirmwareAmbitAdapterNote } from "@/components/iot-devices/firmware/firmware-ambit-adapter-note";
import type { FamilyFlashEligibility } from "@/components/iot-devices/groups/group-bench-flash-eligibility";
import { GroupBenchFlashReleaseSelect } from "@/components/iot-devices/groups/group-bench-flash-release-select";
import type { BenchFlashFamily } from "@/util/firmware-family";
import { getSensorFamilyLabel } from "@/util/sensor-family";

import type { CalibrationFamily } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { FirmwareRelease } from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import { useTranslation } from "@repo/i18n";

interface CalibrationSittingReleaseProps {
  family: CalibrationFamily;
  eligibility: FamilyFlashEligibility;
  /** The family's releases a bench can flash, newest first; undefined while they load. */
  releases: FirmwareRelease[] | undefined;
  isError: boolean;
  /** The picked tag, or null when the tray runs with no flash. */
  picked: string | null;
  /** Nobody picked yet, so `picked` is the page's own choice. */
  isDefault: boolean;
  disabled: boolean;
  onPick: (family: BenchFlashFamily, tag: string | null) => void;
  onRetry: () => void;
}

/** The release each unit of the tray is flashed with before it is calibrated, as the group flash picks it. */
export function CalibrationSittingRelease({
  family,
  eligibility,
  releases,
  isError,
  picked,
  isDefault,
  disabled,
  onPick,
  onRetry,
}: CalibrationSittingReleaseProps) {
  const { t } = useTranslation("iot");

  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium">{t("iot.calibration.sitting.prepare.flashTitle")}</p>
      {eligibility.kind === "eligible" ? (
        <>
          <GroupBenchFlashReleaseSelect
            family={eligibility.family}
            releases={releases}
            keepsRunning={false}
            isError={isError}
            picked={picked}
            isDefault={isDefault}
            disabled={disabled}
            onPick={onPick}
            onRetry={onRetry}
          />
          <p className="text-muted-foreground text-xs">
            {t("iot.calibration.sitting.prepare.flashHint")}
          </p>
          <FirmwareAmbitAdapterNote family={eligibility.family} />
        </>
      ) : (
        <p className="text-muted-foreground text-sm">
          {t(`iot.groups.bench.flash.ineligible.${eligibility.reason}`, {
            productName: getSensorFamilyLabel(family),
          })}
        </p>
      )}
    </div>
  );
}
