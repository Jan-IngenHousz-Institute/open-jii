"use client";

import { PanelCard } from "@/components/iot-devices/monitoring/panel-card";
import { useDeviceActions } from "@/hooks/iot/useDeviceActions/useDeviceActions";
import { useState } from "react";

import type { DeviceAction } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { EmptyState } from "@repo/ui/components/empty-state";
import { Skeleton } from "@repo/ui/components/skeleton";

import { FirmwareFlashRow } from "./firmware-flash-row";

/** The device's flashes from the device action record, apart from the versions it reported. */
export function FirmwareFlashList({ deviceId }: { deviceId: string }) {
  const { t } = useTranslation("iot");
  const [page, setPage] = useState(1);
  const { data, isLoading, isError } = useDeviceActions(deviceId, "flash", page);

  const totalPages = data?.totalPages ?? 1;
  const hasPages = totalPages > 1;

  function showPreviousPage() {
    setPage(page - 1);
  }

  function showNextPage() {
    setPage(page + 1);
  }

  function renderFlash(action: DeviceAction) {
    return action.kind === "flash" && <FirmwareFlashRow key={action.id} flash={action} />;
  }

  function renderPager() {
    return (
      <div className="flex items-center justify-end gap-2 text-xs">
        <span className="text-muted-foreground">
          {t("iot.devices.pageOf", { page, total: totalPages })}
        </span>
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={showPreviousPage}>
          {t("iot.devices.monitoring.previous")}
        </Button>
        <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={showNextPage}>
          {t("iot.devices.monitoring.next")}
        </Button>
      </div>
    );
  }

  function renderBody() {
    if (isLoading) {
      return <Skeleton className="h-24 w-full" />;
    }
    if (isError) {
      return (
        <EmptyState
          size="inline"
          variant="error"
          description={t("iot.devices.firmware.flashes.loadError")}
        />
      );
    }
    if (!data || data.items.length === 0) {
      return <EmptyState size="inline" description={t("iot.devices.firmware.flashes.empty")} />;
    }
    return (
      <div className="min-w-0 space-y-3">
        <ul className="max-h-96 divide-y overflow-y-auto rounded-lg border">
          {data.items.map(renderFlash)}
        </ul>
        {hasPages && renderPager()}
      </div>
    );
  }

  return (
    <PanelCard
      title={t("iot.devices.firmware.flashes.title")}
      description={t("iot.devices.firmware.flashes.description")}
    >
      {renderBody()}
    </PanelCard>
  );
}
