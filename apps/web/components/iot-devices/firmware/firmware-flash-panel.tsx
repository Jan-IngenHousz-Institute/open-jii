"use client";

import { PanelCard } from "@/components/iot-devices/monitoring/panel-card";
import { useBenchFlash } from "@/hooks/iot/useBenchFlash/useBenchFlash";
import { useDeviceActions } from "@/hooks/iot/useDeviceActions/useDeviceActions";
import { useIotBrowserSupport } from "@/hooks/iot/useIotBrowserSupport";
import { flashChoice, isFlashableAmbitRelease, newerFirmwareVersion } from "@/util/firmware-family";
import { Zap } from "lucide-react";
import { useState } from "react";

import type { FirmwareRelease } from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { EmptyState } from "@repo/ui/components/empty-state";

import { FirmwareFlashReleasePicker } from "./firmware-flash-release-picker";
import { FirmwareFlashStatus } from "./firmware-flash-status";

interface FirmwareFlashPanelProps {
  deviceId: string;
  serialNumber: string;
  releases: FirmwareRelease[];
  /** The newest version the device reported over the network, if any. */
  reportedVersion: string | null;
}

/** Flashes an Ambit release onto this device's unit, plugged into the bench computer. */
export function FirmwareFlashPanel({
  deviceId,
  serialNumber,
  releases,
  reportedVersion,
}: FirmwareFlashPanelProps) {
  const { t } = useTranslation("iot");
  const { serial: hasSerial } = useIotBrowserSupport("ambit");
  const { state, flash, chooseAgain } = useBenchFlash({ deviceId, serialNumber });
  const { data: flashes } = useDeviceActions(deviceId, "flash", 1);
  const [pickedTag, setPickedTag] = useState<string | null>(null);

  // A unit flashed at the bench reports nothing over the network until it is deployed.
  const lastFlashed =
    flashes?.items.find((entry) => entry.outcome === "succeeded")?.written.version ?? null;
  const running = newerFirmwareVersion(reportedVersion, lastFlashed);

  const flashable = releases.filter(isFlashableAmbitRelease);
  const newestStable = flashable.find(
    (release) => !release.prerelease && flashChoice(release.version, running) === "update",
  );
  const picked = flashable.find(
    (release) => release.version === (pickedTag ?? newestStable?.version),
  );
  const choice = picked === undefined ? undefined : flashChoice(picked.version, running);

  const isBusy = state.kind === "choosingPort" || state.kind === "running";
  const isRefused = choice === "older";
  const canFlash = hasSerial && picked !== undefined && !isRefused && !isBusy;

  function handleFlash() {
    if (picked !== undefined) {
      void flash(picked);
    }
  }

  function handleChooseAgain() {
    void chooseAgain();
  }

  function renderAction() {
    if (picked === undefined) {
      return null;
    }

    const label =
      choice === "reflash"
        ? t("iot.devices.firmware.flash.reflash", { version: picked.version })
        : t("iot.devices.firmware.flash.update", { version: picked.version });

    return (
      <Button onClick={handleFlash} disabled={!canFlash}>
        <Zap className="mr-2 size-4" aria-hidden />
        {label}
      </Button>
    );
  }

  function renderBody() {
    if (flashable.length === 0) {
      return <EmptyState size="inline" description={t("iot.devices.firmware.flash.noRelease")} />;
    }

    return (
      <div className="space-y-4">
        <FirmwareFlashReleasePicker
          releases={flashable}
          picked={picked}
          choice={choice}
          running={running}
          disabled={isBusy}
          onPick={setPickedTag}
        />
        <p className="text-muted-foreground text-xs">
          {hasSerial
            ? t("iot.devices.firmware.flash.plugIn")
            : t("iot.devices.firmware.flash.noSerial")}
        </p>
        {renderAction()}
        <FirmwareFlashStatus state={state} onChooseAgain={handleChooseAgain} />
      </div>
    );
  }

  return (
    <PanelCard
      title={t("iot.devices.firmware.flash.title")}
      description={t("iot.devices.firmware.flash.description")}
    >
      {renderBody()}
    </PanelCard>
  );
}
