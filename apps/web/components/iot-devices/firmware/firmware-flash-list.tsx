"use client";

import { PanelCard } from "@/components/iot-devices/monitoring/panel-card";

import type { FlashAction } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import { useTranslation } from "@repo/i18n";
import { EmptyState } from "@repo/ui/components/empty-state";
import { Skeleton } from "@repo/ui/components/skeleton";

import { FirmwareFlashRow } from "./firmware-flash-row";

interface FirmwareFlashListProps {
  flashes: FlashAction[] | undefined;
  isLoading: boolean;
  isError: boolean;
}

/** The device's flashes from the device action record, apart from the versions it reported. */
export function FirmwareFlashList({ flashes, isLoading, isError }: FirmwareFlashListProps) {
  const { t } = useTranslation("iot");

  function renderFlash(flash: FlashAction) {
    return <FirmwareFlashRow key={flash.id} flash={flash} />;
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
    if (!flashes || flashes.length === 0) {
      return <EmptyState size="inline" description={t("iot.devices.firmware.flashes.empty")} />;
    }
    return (
      <ul className="max-h-96 divide-y overflow-y-auto rounded-lg border">
        {flashes.map(renderFlash)}
      </ul>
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
