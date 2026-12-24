"use client";

import { FirmwareDeliveryGuide } from "@/components/iot-devices/firmware/firmware-delivery-guide";
import { FirmwareFlashList } from "@/components/iot-devices/firmware/firmware-flash-list";
import { FirmwareFlashPanel } from "@/components/iot-devices/firmware/firmware-flash-panel";
import { FirmwareRecalibrationNotice } from "@/components/iot-devices/firmware/firmware-recalibration-notice";
import { FirmwareReleaseList } from "@/components/iot-devices/firmware/firmware-release-list";
import { resolveMonitoringPreset } from "@/components/iot-devices/monitoring/monitoring-range";
import { PanelCard } from "@/components/iot-devices/monitoring/panel-card";
import { TabBodyHeader } from "@/components/iot-devices/tab-body-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { useDeviceFirmwareHistory } from "@/hooks/iot/useDeviceFirmwareHistory/useDeviceFirmwareHistory";
import { useIotDevice } from "@/hooks/iot/useIotDevice/useIotDevice";
import { useIotFirmwareReleases } from "@/hooks/iot/useIotFirmwareReleases/useIotFirmwareReleases";
import { useLocale } from "@/hooks/useLocale";
import {
  hasManagedFirmware,
  isBenchFlashFamily,
  isSameFirmwareVersion,
  latestReportedVersion,
} from "@/util/firmware-family";
import { AlertTriangle, ArrowRight, CheckCircle2, HelpCircle } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useMemo } from "react";

import { allowsDeviceAction } from "@repo/api/domains/iot/device-actions";
import { getOpenAPIError } from "@repo/api/shared/openapi-error";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { EmptyState } from "@repo/ui/components/empty-state";
import { Skeleton } from "@repo/ui/components/skeleton";

// Firmware is reported with measurements, so the window has to be wide enough
// that a daily-reporting device still tells us what it runs.
const FIRMWARE_LOOKBACK = "last30d" as const;

/**
 * Firmware surface: what this device runs, a flash at the bench for whoever may
 * flash it, what was flashed onto it at a bench, what JII has published, and how
 * an update reaches it. Rollouts are started from a reviewed workflow, never from
 * here.
 */
export default function DeviceFirmwarePage() {
  const { t } = useTranslation("iot");
  const locale = useLocale();
  const params = useParams<{ deviceId: string }>();
  const deviceId = params.deviceId;
  const router = useRouter();

  const { data: device } = useIotDevice(deviceId);
  const family = device?.deviceType;
  const isManaged = family !== undefined && hasManagedFirmware(family);

  // Both queries wait for the family: a device with no JII firmware line shows
  // no tab, so neither the warehouse scan nor the release read is worth paying.
  const range = useMemo(() => resolveMonitoringPreset(FIRMWARE_LOOKBACK), []);
  const {
    data: firmwareHistory,
    isError: isHistoryError,
    isLoading: isHistoryLoading,
  } = useDeviceFirmwareHistory(deviceId, range, { enabled: isManaged });

  // Only a placeholder to keep the input typed: the query is held until the
  // device reports a family JII publishes for.
  const releasesFamily = isManaged ? family : "ambyte";
  const {
    data: releases,
    isLoading,
    isLoadingError,
    error,
    refetch: refetchReleases,
  } = useIotFirmwareReleases(releasesFamily, { enabled: isManaged });

  // A family with no repository configured yet is a gap, not a fault: the
  // backend answers 404 for it, and "we publish nothing here yet" is the
  // honest thing to show rather than a generic failure.
  const hasNoFirmwareLine = getOpenAPIError(error)?.status === 404;

  // Families without a JII firmware line have no tab; a direct visit leaves.
  const detailPath = `/${locale}/platform/devices/${deviceId}`;
  const hasNoSurface = device !== undefined && !isManaged;

  useEffect(() => {
    // `replace`, not `push`: this route is not somewhere to come back to.
    if (hasNoSurface) {
      router.replace(detailPath);
    }
  }, [hasNoSurface, detailPath, router]);

  if (device === undefined || !isManaged) {
    return null;
  }

  const installed = latestReportedVersion(firmwareHistory?.versions ?? []);
  const latest = (releases?.releases ?? []).find((release) => release.latest) ?? null;

  const benchFamily = isBenchFlashFamily(family) ? family : null;
  // A later read that fails leaves the panel, which may be writing or hold a settings image.
  const mayFlash =
    benchFamily !== null &&
    allowsDeviceAction(device.capabilities, "flashAtBench") &&
    releases !== undefined;

  function renderReleases() {
    if (hasNoFirmwareLine) {
      return <EmptyState size="inline" description={t("iot.devices.firmware.noFirmwareLine")} />;
    }
    if (isLoadingError) {
      return (
        <EmptyState
          size="inline"
          variant="error"
          description={t("iot.devices.firmware.loadError")}
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                void refetchReleases();
              }}
            >
              {t("iot.onboarding.retry")}
            </Button>
          }
        />
      );
    }
    if (isLoading) {
      return <Skeleton className="h-48 w-full rounded-lg" />;
    }
    return <FirmwareReleaseList releases={releases?.releases ?? []} installedVersion={installed} />;
  }

  function renderVersionChip(version: string) {
    return <span className="bg-muted rounded-md px-2 py-1 font-mono text-sm">{version}</span>;
  }

  // Sequential guards rather than precomputed flags: each arm narrows the two
  // nullable versions it actually reads.
  function renderStatus() {
    // An unfinished scan reads as `installed === null` too, so answer it before
    // the guards below claim the device never reported.
    if (isHistoryLoading) {
      return <Skeleton className="h-8 w-64" />;
    }
    // A failed scan is not the same as a device that never reported, and
    // saying "has not reported" for a warehouse error would be a lie.
    if (isHistoryError) {
      return (
        <p className="text-muted-foreground flex items-center gap-2 text-sm">
          <AlertTriangle className="h-4 w-4" aria-hidden />
          {t("iot.devices.firmware.versionUnavailable")}
        </p>
      );
    }
    if (installed === null) {
      return (
        <p className="text-muted-foreground flex items-center gap-2 text-sm">
          <HelpCircle className="h-4 w-4" aria-hidden />
          {t("iot.devices.firmware.unknownVersion")}
        </p>
      );
    }

    const isCurrent = latest !== null && isSameFirmwareVersion(installed, latest.version);

    return (
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          {renderVersionChip(installed)}
          {latest !== null && !isCurrent && (
            <>
              <ArrowRight className="text-muted-foreground size-4" aria-hidden />
              {renderVersionChip(latest.version)}
              <StatusBadge tone="stale">
                <AlertTriangle className="mr-1 size-3" aria-hidden />
                {t("iot.devices.firmware.updateAvailableShort")}
              </StatusBadge>
            </>
          )}
          {isCurrent && (
            <StatusBadge tone="active">
              <CheckCircle2 className="mr-1 size-3" aria-hidden />
              {t("iot.devices.firmware.upToDateShort")}
            </StatusBadge>
          )}
        </div>
        <p className="text-muted-foreground text-xs">{t("iot.devices.firmware.reportedCaption")}</p>
      </div>
    );
  }

  return (
    <div>
      <TabBodyHeader
        title={t("iot.devices.firmware.title")}
        description={t("iot.devices.firmware.description")}
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="space-y-6">
          <PanelCard title={t("iot.devices.firmware.currentTitle")}>
            <div className="space-y-4">
              {renderStatus()}
              <FirmwareRecalibrationNotice device={device} />
            </div>
          </PanelCard>

          {mayFlash && (
            <FirmwareFlashPanel
              family={benchFamily}
              device={device}
              releases={releases.releases}
              reportedVersion={installed}
            />
          )}

          <FirmwareFlashList deviceId={deviceId} />

          <PanelCard
            title={t("iot.devices.firmware.releasesTitle")}
            description={t("iot.devices.firmware.releasesHint")}
          >
            {renderReleases()}
          </PanelCard>
        </div>

        <div className="lg:sticky lg:top-20 lg:self-start">
          <FirmwareDeliveryGuide defaultOpen hasBenchFlash={mayFlash} />
        </div>
      </div>
    </div>
  );
}
