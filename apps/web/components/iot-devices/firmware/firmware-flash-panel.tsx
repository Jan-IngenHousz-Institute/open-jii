"use client";

import { CredentialConfirmDialog } from "@/components/iot-devices/credential-confirm-dialog";
import { PanelCard } from "@/components/iot-devices/monitoring/panel-card";
import { ApiErrorDetail } from "@/components/shared/api-error-detail";
import { useAmbyteSettingsImage } from "@/hooks/iot/useAmbyteSettingsImage/useAmbyteSettingsImage";
import type { HeldSettingsImage } from "@/hooks/iot/useAmbyteSettingsImage/useAmbyteSettingsImage";
import { unfinishedWriteOf } from "@/hooks/iot/useBenchFlash/bench-flash";
import type { KeptRelease } from "@/hooks/iot/useBenchFlash/bench-flash";
import type { CheckedRelease } from "@/hooks/iot/useBenchFlash/checked-release";
import type { ResetPort } from "@/hooks/iot/useBenchFlash/serial-unit-restart";
import { useBenchFlash } from "@/hooks/iot/useBenchFlash/useBenchFlash";
import type { ReadyUnit } from "@/hooks/iot/useBenchFlash/useBenchFlash";
import { useDeviceActions } from "@/hooks/iot/useDeviceActions/useDeviceActions";
import { useIotBrowserSupport } from "@/hooks/iot/useIotBrowserSupport";
import { useLocale } from "@/hooks/useLocale";
import { describeApiError, describeReason } from "@/util/apiError";
import { resolveDeviceLabel } from "@/util/device-presentation";
import {
  FLASHABLE_RELEASE,
  bareFirmwareVersion,
  defaultRelease,
  flashChoice,
  newerFirmwareVersion,
} from "@/util/firmware-family";
import type { BenchFlashFamily } from "@/util/firmware-family";
import { Usb, Zap } from "lucide-react";
import { useState } from "react";

import type { FirmwareRelease } from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import { isComparableSerial } from "@repo/api/domains/iot/iot.schema";
import type { IotDeviceDetail } from "@repo/api/domains/iot/iot.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { EmptyState } from "@repo/ui/components/empty-state";

import { FirmwareAmbitAdapterNote } from "./firmware-ambit-adapter-note";
import { FirmwareAmbyteHeldImage } from "./firmware-ambyte-held-image";
import { FirmwareAmbyteSettingsForm } from "./firmware-ambyte-settings-form";
import type { AmbyteSettingsValues, AmbyteWriteMode } from "./firmware-ambyte-settings-form";
import { FirmwareFlashRangeWarning } from "./firmware-flash-range-warning";
import { FirmwareFlashReleasePicker } from "./firmware-flash-release-picker";
import { FirmwareFlashStatus } from "./firmware-flash-status";
import { FirmwareFlashUncheckedDialog } from "./firmware-flash-unchecked-dialog";

interface FirmwareFlashPanelProps {
  family: BenchFlashFamily;
  device: IotDeviceDetail;
  releases: FirmwareRelease[];
  /** The newest version the device reported over the network, if any. */
  reportedVersion: string | null;
  /** A port already chosen for this device's unit, reset since; the panel asks the unit once it is back. */
  port?: ResetPort;
  /** A page that identifies the unit on every chosen port takes the choosing over. */
  onChoosePort?: () => void;
  /** Whether a settings image issued for the unit is in this panel's memory. */
  onHeldChange?: (holdsImage: boolean) => void;
  /** Whether a flash is on its way, from its release's check until the unit's last one. */
  onFlashingChange?: (isFlashing: boolean) => void;
}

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
  onChoosePort,
  onHeldChange,
  onFlashingChange,
}: FirmwareFlashPanelProps) {
  const { t } = useTranslation("iot");
  const locale = useLocale();
  const { serial: hasSerial } = useIotBrowserSupport(family);
  const { state, connect, check, confirmUnit, flash, writeSettings, chooseAgain } = useBenchFlash(
    { deviceId: device.id, serialNumber: device.serialNumber, family },
    port,
  );
  const settingsImage = useAmbyteSettingsImage(device.id);
  const {
    data: flashes,
    isSuccess: isFlashesRead,
    isPlaceholderData: isOtherDevices,
  } = useDeviceActions(device.id, "flash", 1);
  const [pickedTag, setPickedTag] = useState<string | null>(null);
  const [heldFor, setHeldFor] = useState<SettingsTarget | null>(null);
  const [confirming, setConfirming] = useState<PendingWrite | null>(null);
  const [isUnitConfirmOpen, setIsUnitConfirmOpen] = useState(false);

  // A unit flashed at the bench reports nothing over the network until it is deployed.
  const lastFlash = flashes?.items.find((entry) => entry.outcome === "succeeded");
  const lastFlashed = lastFlash?.kind === "flash" ? lastFlash.written.version : null;
  const knownVersion = newerFirmwareVersion(reportedVersion, lastFlashed);
  // A list that failed to load again keeps its old rows, which may miss a flash since.
  const unfinished = isFlashesRead && !isOtherDevices ? unfinishedWriteOf(flashes.items) : null;
  const unitVersion = state.kind === "ready" ? state.reported : null;
  // The platform's versions stand in only when the unit names none.
  const running = unitVersion ?? knownVersion;

  const flashable = releases.filter(FLASHABLE_RELEASE[family]);
  const picked =
    pickedTag === null
      ? defaultRelease(family, flashable, running)
      : flashable.find((release) => release.version === pickedTag);
  const choice = picked === undefined ? undefined : flashChoice(family, picked.version, running);

  const isAmbyte = family === "ambyte";
  const isUnitCheckable = isComparableSerial(device.serialNumber, family);
  const isBusy =
    state.kind === "choosingPort" || state.kind === "readingUnit" || state.kind === "running";
  const isChecking =
    state.kind === "ready" && state.check !== undefined && state.check.kind !== "refused";
  const isRefused = choice === "older";
  const canChoosePort = hasSerial && !isBusy;
  const plugIn =
    onChoosePort === undefined
      ? t("iot.devices.firmware.flash.plugIn")
      : t("iot.devices.flashUnit.plugInNext");
  const portHint = hasSerial ? plugIn : t("iot.devices.firmware.flash.noSerial");
  const canFlash = picked !== undefined && !isRefused;
  const isReadingHandedPort = port !== undefined && state.kind === "readingUnit";
  const isOtherUnit = state.kind === "otherUnit" || state.kind === "otherFamily";
  const showsPortStep =
    state.kind !== "ready" && state.kind !== "running" && !isOtherUnit && !isReadingHandedPort;
  // A device with a certificate loses it the moment a settings image is issued.
  const rotatesCertificate = device.status === "active";
  // The unit has the image by then, and the page only waits for its Wi-Fi.
  const isAwaitingNetwork = state.kind === "running" && state.stage === "joining";
  const isConnected = device.connectivity?.connected === true;
  const { issueFailure } = settingsImage;

  function handleChoosePort() {
    if (onChoosePort !== undefined) {
      onChoosePort();
      return;
    }

    setPickedTag(null);
    void connect();
  }

  async function runFlash(steps: () => Promise<void>) {
    onFlashingChange?.(true);
    try {
      await steps();
    } finally {
      onFlashingChange?.(false);
    }
  }

  async function checkAndFlash(ready: ReadyUnit, release: FirmwareRelease) {
    const checked = await check(ready, release, unfinished);
    if (checked !== undefined) {
      await flash(ready, checked);
    }
  }

  function flashPicked() {
    if (state.kind === "ready" && picked !== undefined) {
      void runFlash(() => checkAndFlash(state, picked));
    }
  }

  function handleFlash() {
    if (isUnitCheckable) {
      flashPicked();
      return;
    }
    setIsUnitConfirmOpen(true);
  }

  function handleConfirmUnit() {
    setIsUnitConfirmOpen(false);
    flashPicked();
  }

  function handleChooseAgain() {
    void chooseAgain();
  }

  function holdFor(target: SettingsTarget) {
    setHeldFor(target);
    onHeldChange?.(true);
  }

  function dropHeld() {
    settingsImage.drop();
    setHeldFor(null);
    onHeldChange?.(false);
  }

  async function writeHeld(
    unit: ReadyUnit,
    held: HeldSettingsImage,
    onto: CheckedRelease | KeptRelease,
  ) {
    const settings = { held, record: settingsImage.credentialsRecord(held) };
    const result =
      "keeps" in onto
        ? await writeSettings(unit, onto, settings)
        : await flash(unit, onto, settings);

    const isTaken = result?.outcome === "succeeded";
    const isOutdated =
      result?.outcome === "failed" && result.failure.code === "CREDENTIALS_REPLACED";
    // Any other end keeps the bytes for a retry.
    if (isTaken || isOutdated) {
      dropHeld();
    }
  }

  /** The release found fit for the unit, or undefined once the panel says why it was refused. */
  function checkTarget(ready: ReadyUnit, target: SettingsTarget) {
    return target.mode === "release"
      ? check(ready, target.release, unfinished)
      : Promise.resolve<KeptRelease>({ keeps: target.running });
  }

  /**
   * Issuing rotates the certificate, so a release that will not be written, or a unit swapped or
   * unplugged since it was read, is refused before it.
   */
  async function issueAndWrite(ready: ReadyUnit, { values, target }: PendingWrite) {
    const onto = await checkTarget(ready, target);
    const unit = onto && (await confirmUnit(ready));
    if (onto === undefined || unit === undefined) {
      return;
    }

    const firmwareVersion = target.mode === "release" ? target.release.version : target.running;
    const held = await settingsImage.issue({
      experimentId: values.experimentId,
      network: values.network,
      timezone: values.timezone,
      firmwareVersion: bareFirmwareVersion(firmwareVersion),
    });
    if (held === null) {
      return;
    }

    holdFor(target);
    await writeHeld(unit, held, onto);
  }

  async function retryHeld(ready: ReadyUnit, held: HeldSettingsImage, target: SettingsTarget) {
    const onto = await checkTarget(ready, target);
    if (onto !== undefined) {
      await writeHeld(ready, held, onto);
    }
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
    void runFlash(() => issueAndWrite(state, { values, target }));
  }

  function handleConfirmRotate() {
    if (state.kind === "ready" && confirming !== null) {
      setConfirming(null);
      void runFlash(() => issueAndWrite(state, confirming));
    }
  }

  function handleConfirmOpenChange(open: boolean) {
    if (!open) {
      setConfirming(null);
    }
  }

  function handleRetry() {
    const { held } = settingsImage;
    if (state.kind === "ready" && held !== null && heldFor !== null) {
      void runFlash(() => retryHeld(state, held, heldFor));
    }
  }

  function unitVersionText({ reported, storage }: ReadyUnit) {
    if (reported !== null) {
      return t("iot.devices.firmware.flash.unitRuns", { version: reported });
    }
    if (isAmbyte && storage.kind === "unknown") {
      return unfinished === null
        ? t("iot.devices.firmware.flash.ambyte.unitUnanswered")
        : t("iot.devices.firmware.flash.ambyte.unitUnfinished", { version: unfinished.tag });
    }
    if (isAmbyte && storage.kind === "blank") {
      return t("iot.devices.firmware.flash.ambyte.unitErased");
    }
    if (knownVersion !== null) {
      return t("iot.devices.firmware.flash.unitSilent", { version: knownVersion });
    }
    return isAmbyte
      ? t("iot.devices.firmware.flash.ambyte.unitUnnamed")
      : t("iot.devices.firmware.flash.unitBlank");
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
        <p className="text-muted-foreground text-xs">{portHint}</p>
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
      <>
        <FirmwareFlashReleasePicker
          releases={flashable}
          picked={picked}
          choice={choice}
          running={running}
          onPick={setPickedTag}
        />
        {canFlash && (
          <FirmwareFlashRangeWarning deviceId={device.id} releaseVersion={picked.version} />
        )}
      </>
    );
  }

  function renderChooseOtherPort() {
    return (
      <Button variant="outline" onClick={handleChoosePort} disabled={settingsImage.isIssuing}>
        {t("iot.devices.firmware.flash.chooseOtherPort")}
      </Button>
    );
  }

  // With an image held, the retry above is the way on; another image would rotate again.
  function renderAmbyteChoice(ready: ReadyUnit) {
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

  function renderReleaseChoice() {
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

  /** Credentials go only to a unit the platform can check, so such an Ambyte takes a release alone. */
  function renderNoCredentials() {
    const values = { deviceSerial: device.serialNumber };
    return (
      <p className="text-status-stale-foreground text-sm">
        {describeReason("UNIT_NOT_COMPARABLE", values, t, locale)}
      </p>
    );
  }

  function renderChoice(ready: ReadyUnit) {
    return (
      <fieldset disabled={isChecking} className="space-y-4">
        <p className="text-sm">{unitVersionText(ready)}</p>
        {!isUnitCheckable && isAmbyte && renderNoCredentials()}
        {isUnitCheckable && isAmbyte ? renderAmbyteChoice(ready) : renderReleaseChoice()}
      </fieldset>
    );
  }

  function renderHeldImage() {
    if (settingsImage.held === null || heldFor === null || isAwaitingNetwork) {
      return null;
    }

    return (
      <FirmwareAmbyteHeldImage
        retryLabel={retryLabel(heldFor)}
        canRetry={state.kind === "ready" && !isChecking}
        onRetry={handleRetry}
        onStartOver={dropHeld}
      />
    );
  }

  function renderIssueFailure() {
    if (issueFailure === null) {
      return null;
    }

    const { error, certificate } = issueFailure;
    const isKept = certificate === "kept";
    return (
      <div role="alert" className="space-y-1 text-sm">
        <p className="text-destructive">
          {isKept
            ? t("iot.devices.firmware.flash.ambyte.issueFailed")
            : describeReason("SETTINGS_IMAGE_NOT_RECEIVED", {}, t, locale)}
          <ApiErrorDetail error={describeApiError(error, t, locale)} />
        </p>
        {!isKept && <p>{t(`iot.devices.firmware.flash.ambyte.certificate.${certificate}`)}</p>}
      </div>
    );
  }

  function renderBody() {
    if (flashable.length === 0) {
      return (
        <div className="space-y-4">
          <EmptyState size="inline" description={t("iot.devices.firmware.flash.noRelease")} />
          {onChoosePort !== undefined && renderChooseOtherPort()}
        </div>
      );
    }

    return (
      <div className="space-y-4">
        {renderHeldImage()}
        {state.kind === "ready" && renderChoice(state)}
        {showsPortStep && renderPortStep()}
        {renderIssueFailure()}
        <FirmwareFlashStatus state={state} onChooseAgain={handleChooseAgain} />
        {isOtherUnit && renderChooseOtherPort()}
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
      {picked !== undefined && (
        <FirmwareFlashUncheckedDialog
          open={isUnitConfirmOpen}
          onOpenChange={setIsUnitConfirmOpen}
          deviceName={resolveDeviceLabel(device, t)}
          serial={device.serialNumber}
          version={picked.version}
          onConfirm={handleConfirmUnit}
        />
      )}
    </PanelCard>
  );
}
