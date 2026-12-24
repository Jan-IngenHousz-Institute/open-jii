"use client";

import { CredentialConfirmDialog } from "@/components/iot-devices/credential-confirm-dialog";
import { PanelCard } from "@/components/iot-devices/monitoring/panel-card";
import { ApiErrorDetail } from "@/components/shared/api-error-detail";
import { useAmbyteSettingsImage } from "@/hooks/iot/useAmbyteSettingsImage/useAmbyteSettingsImage";
import type { HeldSettingsImage } from "@/hooks/iot/useAmbyteSettingsImage/useAmbyteSettingsImage";
import type { ResetPort } from "@/hooks/iot/useBenchFlash/serial-unit-restart";
import { useBenchFlash } from "@/hooks/iot/useBenchFlash/useBenchFlash";
import type { BenchFlashState } from "@/hooks/iot/useBenchFlash/useBenchFlash";
import { useDeviceActions } from "@/hooks/iot/useDeviceActions/useDeviceActions";
import { useIotBrowserSupport } from "@/hooks/iot/useIotBrowserSupport";
import { useLocale } from "@/hooks/useLocale";
import { describeApiError } from "@/util/apiError";
import {
  bareFirmwareVersion,
  flashChoice,
  isFlashableRelease,
  newerFirmwareVersion,
} from "@/util/firmware-family";
import type { BenchFlashFamily } from "@/util/firmware-family";
import { Usb, Zap } from "lucide-react";
import { useState } from "react";

import type { FirmwareRelease } from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import type { IotDeviceDetail } from "@repo/api/domains/iot/iot.schema";
import { useTranslation } from "@repo/i18n";
import type { SerialPort } from "@repo/iot/transport/web";
import { Button } from "@repo/ui/components/button";
import { EmptyState } from "@repo/ui/components/empty-state";

import { FirmwareAmbitAdapterNote } from "./firmware-ambit-adapter-note";
import { FirmwareAmbyteHeldImage } from "./firmware-ambyte-held-image";
import { FirmwareAmbyteSettingsForm } from "./firmware-ambyte-settings-form";
import type { AmbyteSettingsValues, AmbyteWriteMode } from "./firmware-ambyte-settings-form";
import { FirmwareFlashReleasePicker } from "./firmware-flash-release-picker";
import { FirmwareFlashStatus } from "./firmware-flash-status";

interface FirmwareFlashPanelProps {
  family: BenchFlashFamily;
  device: IotDeviceDetail;
  releases: FirmwareRelease[];
  /** The newest version the device reported over the network, if any. */
  reportedVersion: string | null;
  /** A port already chosen for this device's unit, reset since; the panel asks the unit once it is back. */
  port?: ResetPort;
}

type ReadyState = Extract<BenchFlashState, { kind: "ready" }>;

/** What the held settings image goes onto: a release written with it, or the running one. */
type SettingsTarget =
  | { mode: "release"; release: FirmwareRelease }
  | { mode: "settings"; running: string };

interface PendingWrite {
  values: AmbyteSettingsValues;
  target: SettingsTarget;
}

/**
 * Flashes a release onto this device's unit, plugged into the bench computer. The unit is asked
 * which firmware it runs before a release is offered. An Ambyte's release goes on with a settings
 * image issued for it, or the settings image goes on alone.
 */
export function FirmwareFlashPanel({
  family,
  device,
  releases,
  reportedVersion,
  port,
}: FirmwareFlashPanelProps) {
  const { t } = useTranslation("iot");
  const locale = useLocale();
  const { serial: hasSerial } = useIotBrowserSupport(family);
  const { state, connect, flash, writeSettings, chooseAgain } = useBenchFlash(
    { deviceId: device.id, serialNumber: device.serialNumber, family },
    port,
  );
  const settingsImage = useAmbyteSettingsImage(device.id);
  const { data: flashes } = useDeviceActions(device.id, "flash", 1);
  const [pickedTag, setPickedTag] = useState<string | null>(null);
  const [heldFor, setHeldFor] = useState<SettingsTarget | null>(null);
  const [confirming, setConfirming] = useState<PendingWrite | null>(null);

  // A unit flashed at the bench reports nothing over the network until it is deployed.
  const lastFlash = flashes?.items.find((entry) => entry.outcome === "succeeded");
  const lastFlashed = lastFlash?.kind === "flash" ? lastFlash.written.version : null;
  const knownVersion = newerFirmwareVersion(reportedVersion, lastFlashed);
  const unitVersion = state.kind === "ready" ? state.reported : null;
  // The platform's versions stand in only when the unit names none.
  const running = unitVersion ?? knownVersion;

  const flashable = releases.filter((release) => isFlashableRelease(family, release));
  const newestStable = flashable.find(
    (release) => !release.prerelease && flashChoice(release.version, running) === "update",
  );
  const picked = flashable.find(
    (release) => release.version === (pickedTag ?? newestStable?.version),
  );
  const choice = picked === undefined ? undefined : flashChoice(picked.version, running);

  const isAmbyte = family === "ambyte";
  const isBusy =
    state.kind === "choosingPort" || state.kind === "readingUnit" || state.kind === "running";
  const isRefused = choice === "older";
  const canChoosePort = hasSerial && !isBusy;
  const canFlash = picked !== undefined && !isRefused;
  const isReadingHandedPort = port !== undefined && state.kind === "readingUnit";
  const showsPortStep = state.kind !== "ready" && state.kind !== "running" && !isReadingHandedPort;
  // A device with a certificate loses it the moment a settings image is issued.
  const rotatesCertificate = device.status === "active";
  // The unit has the image by then, and the page only waits for its Wi-Fi.
  const isAwaitingNetwork = state.kind === "running" && state.stage === "joining";
  const isConnected = device.connectivity?.connected === true;
  const issueError =
    settingsImage.issueError === null
      ? null
      : describeApiError(settingsImage.issueError, t, locale);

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

  async function writeHeld(unitPort: SerialPort, held: HeldSettingsImage, target: SettingsTarget) {
    const settings = { held, record: settingsImage.credentialsRecord(held) };
    const result =
      target.mode === "release"
        ? await flash(unitPort, target.release, settings)
        : await writeSettings(unitPort, target.running, settings);

    // The bytes are dropped only once the unit took them; any other end keeps them for a retry.
    if (result?.outcome === "succeeded") {
      settingsImage.drop();
      setHeldFor(null);
    }
  }

  async function issueAndWrite(unitPort: SerialPort, write: PendingWrite) {
    const { values, target } = write;
    const firmwareVersion = target.mode === "release" ? target.release.version : target.running;

    const held = await settingsImage.issue({
      experimentId: values.experimentId,
      networks: values.networks,
      timezone: values.timezone,
      firmwareVersion: bareFirmwareVersion(firmwareVersion),
    });
    if (held === null) {
      return;
    }

    setHeldFor(target);
    await writeHeld(unitPort, held, target);
  }

  function settingsTarget(
    mode: AmbyteWriteMode,
    reported: string | null,
  ): SettingsTarget | undefined {
    if (mode === "release") {
      return picked === undefined ? undefined : { mode, release: picked };
    }
    return reported === null ? undefined : { mode, running: reported };
  }

  function handleSettingsWrite(values: AmbyteSettingsValues, mode: AmbyteWriteMode) {
    const target = state.kind === "ready" ? settingsTarget(mode, state.reported) : undefined;
    if (state.kind !== "ready" || target === undefined) {
      return;
    }

    if (rotatesCertificate) {
      setConfirming({ values, target });
      return;
    }
    void issueAndWrite(state.port, { values, target });
  }

  function handleConfirmRotate() {
    if (state.kind === "ready" && confirming !== null) {
      setConfirming(null);
      void issueAndWrite(state.port, confirming);
    }
  }

  function handleConfirmOpenChange(open: boolean) {
    if (!open) {
      setConfirming(null);
    }
  }

  function handleRetry() {
    if (state.kind === "ready" && settingsImage.held !== null && heldFor !== null) {
      void writeHeld(state.port, settingsImage.held, heldFor);
    }
  }

  function handleStartOver() {
    settingsImage.drop();
    setHeldFor(null);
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

  function retryLabel(target: SettingsTarget) {
    return target.mode === "release"
      ? t("iot.devices.firmware.flash.ambyte.retryRelease", { version: target.release.version })
      : t("iot.devices.firmware.flash.ambyte.retrySettings");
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
        {hasSerial && <FirmwareAmbitAdapterNote family={family} />}
        <Button onClick={handleChoosePort} disabled={!canChoosePort}>
          <Usb className="mr-2 size-4" aria-hidden />
          {t("iot.devices.firmware.flash.choosePort")}
        </Button>
      </div>
    );
  }

  function renderPicker() {
    return (
      <FirmwareFlashReleasePicker
        releases={flashable}
        picked={picked}
        choice={choice}
        running={running}
        onPick={setPickedTag}
      />
    );
  }

  function renderChooseOtherPort() {
    return (
      <Button variant="outline" onClick={handleChoosePort}>
        {t("iot.devices.firmware.flash.chooseOtherPort")}
      </Button>
    );
  }

  // With an image held, the retry above is the way on; another image would rotate again.
  function renderAmbyteChoice(ready: ReadyState) {
    if (settingsImage.held !== null) {
      return renderChooseOtherPort();
    }

    return (
      <>
        {renderPicker()}
        <FirmwareAmbyteSettingsForm
          releaseVersion={canFlash ? picked.version : null}
          runningVersion={ready.reported}
          isIssuing={settingsImage.isIssuing}
          onWrite={handleSettingsWrite}
        />
        {renderChooseOtherPort()}
      </>
    );
  }

  function renderAmbitChoice() {
    return (
      <>
        {renderPicker()}
        <div className="flex flex-wrap gap-2">
          {renderAction()}
          {renderChooseOtherPort()}
        </div>
      </>
    );
  }

  function renderChoice(ready: ReadyState) {
    return (
      <div className="space-y-4">
        <p className="text-sm">{unitVersionText(ready.reported)}</p>
        {isAmbyte ? renderAmbyteChoice(ready) : renderAmbitChoice()}
      </div>
    );
  }

  function renderHeldImage() {
    if (settingsImage.held === null || heldFor === null || isAwaitingNetwork) {
      return null;
    }

    return (
      <FirmwareAmbyteHeldImage
        retryLabel={retryLabel(heldFor)}
        canRetry={state.kind === "ready"}
        onRetry={handleRetry}
        onStartOver={handleStartOver}
      />
    );
  }

  function renderIssueError() {
    if (issueError === null) {
      return null;
    }

    return (
      <p role="alert" className="text-destructive text-sm">
        {t("iot.devices.firmware.flash.ambyte.issueFailed")}
        <ApiErrorDetail error={issueError} />
      </p>
    );
  }

  function renderBody() {
    if (flashable.length === 0) {
      return <EmptyState size="inline" description={t("iot.devices.firmware.flash.noRelease")} />;
    }

    return (
      <div className="space-y-4">
        {renderHeldImage()}
        {state.kind === "ready" && renderChoice(state)}
        {showsPortStep && renderPortStep()}
        {renderIssueError()}
        <FirmwareFlashStatus state={state} onChooseAgain={handleChooseAgain} />
      </div>
    );
  }

  return (
    <PanelCard
      title={t("iot.devices.firmware.flash.title")}
      description={
        isAmbyte
          ? t("iot.devices.firmware.flash.ambyteDescription")
          : t("iot.devices.firmware.flash.description")
      }
    >
      {renderBody()}
      <CredentialConfirmDialog
        open={confirming !== null}
        onOpenChange={handleConfirmOpenChange}
        title={t("iot.devices.credentials.rotateTitle")}
        description={t("iot.devices.credentials.rotateConfirm")}
        warning={isConnected ? t("iot.devices.credentials.disconnectWarning") : undefined}
        actionLabel={t("iot.devices.firmware.flash.ambyte.rotateAction")}
        pending={settingsImage.isIssuing}
        onConfirm={handleConfirmRotate}
      />
    </PanelCard>
  );
}
