"use client";

import { PanelCard } from "@/components/iot-devices/monitoring/panel-card";
import type { ResetPort } from "@/hooks/iot/useBenchFlash/serial-unit-restart";
import { useBenchFlash } from "@/hooks/iot/useBenchFlash/useBenchFlash";
import type { BenchFlashState } from "@/hooks/iot/useBenchFlash/useBenchFlash";
import { useDeviceActions } from "@/hooks/iot/useDeviceActions/useDeviceActions";
import { useIotBrowserSupport } from "@/hooks/iot/useIotBrowserSupport";
import { flashChoice, isFlashableAmbitRelease, newerFirmwareVersion } from "@/util/firmware-family";
import { Usb, Zap } from "lucide-react";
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
  /** A port already chosen for this device's unit, reset since; the panel asks the unit once it is back. */
  port?: ResetPort;
}

type ReadyState = Extract<BenchFlashState, { kind: "ready" }>;

/**
 * Flashes an Ambit release onto this device's unit, plugged into the bench computer. The unit is
 * asked which firmware it runs before a release is offered.
 */
export function FirmwareFlashPanel({
  deviceId,
  serialNumber,
  releases,
  reportedVersion,
  port,
}: FirmwareFlashPanelProps) {
  const { t } = useTranslation("iot");
  const { serial: hasSerial } = useIotBrowserSupport("ambit");
  const { state, connect, flash, chooseAgain } = useBenchFlash({ deviceId, serialNumber }, port);
  const { data: flashes } = useDeviceActions(deviceId, "flash", 1);
  const [pickedTag, setPickedTag] = useState<string | null>(null);

  // A unit flashed at the bench reports nothing over the network until it is deployed.
  const lastFlashed =
    flashes?.items.find((entry) => entry.outcome === "succeeded")?.written.version ?? null;
  const knownVersion = newerFirmwareVersion(reportedVersion, lastFlashed);
  const unitVersion = state.kind === "ready" ? state.reported : null;
  // The platform's versions stand in only when the unit names none.
  const running = unitVersion ?? knownVersion;

  const flashable = releases.filter(isFlashableAmbitRelease);
  const newestStable = flashable.find(
    (release) => !release.prerelease && flashChoice(release.version, running) === "update",
  );
  const picked = flashable.find(
    (release) => release.version === (pickedTag ?? newestStable?.version),
  );
  const choice = picked === undefined ? undefined : flashChoice(picked.version, running);

  const isBusy =
    state.kind === "choosingPort" || state.kind === "readingUnit" || state.kind === "running";
  const isRefused = choice === "older";
  const canChoosePort = hasSerial && !isBusy;
  const canFlash = picked !== undefined && !isRefused;
  const isReadingHandedPort = port !== undefined && state.kind === "readingUnit";
  const showsPortStep = state.kind !== "ready" && state.kind !== "running" && !isReadingHandedPort;

  function handleChoosePort() {
    setPickedTag(null);
    void connect();
  }

  function handleFlash() {
    if (state.kind === "ready" && picked !== undefined) {
      void flash(state.port, picked);
    }
  }

  function handleChooseAgain() {
    void chooseAgain();
  }

  function unitVersionText(reported: string | null) {
    if (reported !== null) {
      return t("iot.devices.firmware.flash.unitRuns", { version: reported });
    }
    if (knownVersion !== null) {
      return t("iot.devices.firmware.flash.unitSilent", { version: knownVersion });
    }
    return t("iot.devices.firmware.flash.unitBlank");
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

  function renderPortStep() {
    return (
      <div className="space-y-3">
        <p className="text-muted-foreground text-xs">
          {hasSerial
            ? t("iot.devices.firmware.flash.plugIn")
            : t("iot.devices.firmware.flash.noSerial")}
        </p>
        <Button onClick={handleChoosePort} disabled={!canChoosePort}>
          <Usb className="mr-2 size-4" aria-hidden />
          {t("iot.devices.firmware.flash.choosePort")}
        </Button>
      </div>
    );
  }

  function renderChoice(ready: ReadyState) {
    return (
      <div className="space-y-4">
        <p className="text-sm">{unitVersionText(ready.reported)}</p>
        <FirmwareFlashReleasePicker
          releases={flashable}
          picked={picked}
          choice={choice}
          running={running}
          onPick={setPickedTag}
        />
        <div className="flex flex-wrap gap-2">
          {renderAction()}
          <Button variant="outline" onClick={handleChoosePort}>
            {t("iot.devices.firmware.flash.chooseOtherPort")}
          </Button>
        </div>
      </div>
    );
  }

  function renderBody() {
    if (flashable.length === 0) {
      return <EmptyState size="inline" description={t("iot.devices.firmware.flash.noRelease")} />;
    }

    return (
      <div className="space-y-4">
        {state.kind === "ready" && renderChoice(state)}
        {showsPortStep && renderPortStep()}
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
