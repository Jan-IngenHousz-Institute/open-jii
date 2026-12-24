"use client";

import { FirmwareFlashPanel } from "@/components/iot-devices/firmware/firmware-flash-panel";
import { resolveMonitoringPreset } from "@/components/iot-devices/monitoring/monitoring-range";
import type { ResetPort } from "@/hooks/iot/useBenchFlash/serial-unit-restart";
import { useDeviceFirmwareHistory } from "@/hooks/iot/useDeviceFirmwareHistory/useDeviceFirmwareHistory";
import { useIotDevice } from "@/hooks/iot/useIotDevice/useIotDevice";
import { useIotFirmwareReleases } from "@/hooks/iot/useIotFirmwareReleases/useIotFirmwareReleases";
import { useLocale } from "@/hooks/useLocale";
import type { BenchFlashFamily } from "@/util/firmware-family";
import { latestReportedVersion } from "@/util/firmware-family";
import { ExternalLink } from "lucide-react";
import { useMemo } from "react";

import { allowsDeviceAction } from "@repo/api/domains/iot/device-actions";
import type { IotDevice } from "@repo/api/domains/iot/iot.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { EmptyState } from "@repo/ui/components/empty-state";
import { Skeleton } from "@repo/ui/components/skeleton";

import { FlashUnitNextPort } from "./flash-unit-next-port";

interface FlashUnitDeviceProps {
  family: BenchFlashFamily;
  device: IotDevice;
  port: ResetPort;
  onChoosePort: () => void;
  onHeldChange: (holdsImage: boolean) => void;
  onFlashingChange: (isFlashing: boolean) => void;
}

// The Firmware tab's window, so the panel judges releases the same way in both places.
const FIRMWARE_LOOKBACK = "last30d" as const;

/**
 * The flash panel for the device the unit is, on the port already chosen. The device's page
 * opens in a new tab only, because leaving this page would close the port.
 */
export function FlashUnitDevice({
  family,
  device,
  port,
  onChoosePort,
  onHeldChange,
  onFlashingChange,
}: FlashUnitDeviceProps) {
  const { t } = useTranslation("iot");
  const locale = useLocale();
  const deviceRead = useIotDevice(device.id);
  const releases = useIotFirmwareReleases(family);
  const range = useMemo(() => resolveMonitoringPreset(FIRMWARE_LOOKBACK), []);
  const { data: history } = useDeviceFirmwareHistory(device.id, range);

  const detail = deviceRead.data;
  const name = device.name ?? device.serialNumber;
  const mayFlash = detail !== undefined && allowsDeviceAction(detail.capabilities, "flashAtBench");
  // A later read that fails leaves the panel, which may be writing or hold a settings image.
  const isLoadFailed = deviceRead.isLoadingError || releases.isLoadingError;

  function handleRetry() {
    if (deviceRead.isLoadingError) {
      void deviceRead.refetch();
    }
    if (releases.isLoadingError) {
      void releases.refetch();
    }
  }

  function renderFlash() {
    if (isLoadFailed) {
      return (
        <div className="space-y-4">
          <EmptyState
            size="inline"
            variant="error"
            description={t("iot.devices.firmware.loadError")}
            action={
              <Button variant="outline" size="sm" onClick={handleRetry}>
                {t("iot.onboarding.retry")}
              </Button>
            }
          />
          <FlashUnitNextPort onChoosePort={onChoosePort} />
        </div>
      );
    }

    if (detail === undefined || releases.data === undefined) {
      return <Skeleton className="h-48 w-full rounded-lg" />;
    }

    if (!mayFlash) {
      return (
        <div className="space-y-4">
          <p className="text-sm">{t("iot.devices.flashUnit.mayNotFlash", { name })}</p>
          <FlashUnitNextPort onChoosePort={onChoosePort} />
        </div>
      );
    }

    return (
      <FirmwareFlashPanel
        family={family}
        device={detail}
        releases={releases.data.releases}
        reportedVersion={latestReportedVersion(history?.versions ?? [])}
        port={port}
        onChoosePort={onChoosePort}
        onHeldChange={onHeldChange}
        onFlashingChange={onFlashingChange}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm">{t("iot.devices.flashUnit.matched", { name })}</p>
        <Button asChild variant="link" size="sm">
          <a href={`/${locale}/platform/devices/${device.id}`} target="_blank" rel="noreferrer">
            {t("iot.devices.flashUnit.openDevice")}
            <ExternalLink className="ml-1 size-3" aria-hidden />
          </a>
        </Button>
      </div>
      {renderFlash()}
    </div>
  );
}
