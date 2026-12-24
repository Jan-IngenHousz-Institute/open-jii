"use client";

import { CredentialConfirmDialog } from "@/components/iot-devices/credential-confirm-dialog";
import { FirmwareAmbitAdapterNote } from "@/components/iot-devices/firmware/firmware-ambit-adapter-note";
import { useBenchIdentification } from "@/hooks/iot/useBenchIdentification/useBenchIdentification";
import type {
  BenchIdentificationState,
  IdentifiedUnit,
  NextUnit,
  NoUnit,
} from "@/hooks/iot/useBenchIdentification/useBenchIdentification";
import { useIotBrowserSupport } from "@/hooks/iot/useIotBrowserSupport";
import { useLocale } from "@/hooks/useLocale";
import { describeReason } from "@/util/apiError";
import { isBenchFlashFamily } from "@/util/firmware-family";
import type { BenchFlashFamily } from "@/util/firmware-family";
import { getSensorFamilyLabel } from "@/util/sensor-family";
import { Loader2, Usb } from "lucide-react";
import { useEffect } from "react";

import { useTranslation } from "@repo/i18n";
import type { SerialPort } from "@repo/iot/transport/web";
import { Button } from "@repo/ui/components/button";

import { FlashUnitMatch } from "./flash-unit-match";

interface FlashUnitIdentifyProps {
  family: BenchFlashFamily;
  /** The port of a unit that named this family while another was chosen. */
  port?: SerialPort;
  /** A settings image issued for the identified unit is in memory only. */
  holdsImage: boolean;
  /** Starts over for the family the unit on a port named. */
  onOtherFamily: (family: BenchFlashFamily, port: SerialPort) => void;
  onHeldChange: (holdsImage: boolean) => void;
  onFlashingChange: (isFlashing: boolean) => void;
  onIdentifyingChange: (isIdentifying: boolean) => void;
}

type OtherFamily = Extract<NoUnit, { kind: "otherFamily" }>;

function foundNoUnit(read: BenchIdentificationState | NextUnit): read is NoUnit {
  return (
    read.kind === "refused" ||
    read.kind === "portFlashing" ||
    read.kind === "portNotOpened" ||
    read.kind === "otherFamily"
  );
}

/**
 * Chooses a unit's port and reads the unit in its bootloader, before anything else, and again for
 * every port chosen after it. A unit whose settings image is held stays until its own port is
 * found, or the operator gives the image up for the unit that is there.
 */
export function FlashUnitIdentify({
  family,
  port,
  holdsImage,
  onOtherFamily,
  onHeldChange,
  onFlashingChange,
  onIdentifyingChange,
}: FlashUnitIdentifyProps) {
  const { t } = useTranslation("iot");
  const locale = useLocale();
  const { serial: hasSerial } = useIotBrowserSupport(family);
  const { state, isChoosingPort, identify, identifyKeeping, goOn } = useBenchIdentification(
    family,
    port,
  );

  const next = state.kind === "identified" ? state.next : undefined;
  const isIdentifying = state.kind === "identifying" || next?.kind === "identifying";
  const canChoosePort = !isChoosingPort && !isIdentifying;

  useEffect(() => {
    onIdentifyingChange(isIdentifying);
  }, [isIdentifying, onIdentifyingChange]);

  function handleChoosePort() {
    void (state.kind === "identified" && holdsImage ? identifyKeeping(state) : identify());
  }

  function handleGoOn() {
    if (next?.kind === "other") {
      onHeldChange(false);
      goOn(next.unit);
    }
  }

  function otherFamilyText({ named }: OtherFamily) {
    const label = getSensorFamilyLabel(named);
    return isBenchFlashFamily(named)
      ? t("iot.devices.flashUnit.otherFamily", {
          named: label,
          chosen: getSensorFamilyLabel(family),
        })
      : t("iot.devices.flashUnit.otherFamilyNotFlashed", { named: label });
  }

  function noUnitText(noUnit: NoUnit) {
    switch (noUnit.kind) {
      case "portFlashing":
        return t("iot.devices.firmware.flash.portFlashing");
      case "portNotOpened":
        return t(`iot.groups.bench.unit.failed.${noUnit.reason}`);
      case "otherFamily":
        return otherFamilyText(noUnit);
      case "refused": {
        const { code, values } = noUnit.refusal;
        return describeReason(code, values, t, locale) ?? code;
      }
    }
  }

  // Another family drops what is held for this one, so nothing is offered while an image is.
  function renderGoOnAs({ named, port: namedOn }: OtherFamily) {
    if (holdsImage || !isBenchFlashFamily(named)) {
      return null;
    }

    return (
      <Button variant="outline" onClick={() => onOtherFamily(named, namedOn)}>
        {t("iot.devices.flashUnit.goOnAs", { family: getSensorFamilyLabel(named) })}
      </Button>
    );
  }

  function renderNoUnit(noUnit: NoUnit) {
    return (
      <div className="space-y-3">
        <p role="alert" className="text-destructive text-sm">
          {noUnitText(noUnit)}
        </p>
        {noUnit.kind === "otherFamily" && renderGoOnAs(noUnit)}
      </div>
    );
  }

  function renderIdentifying() {
    return (
      <p role="status" className="text-muted-foreground flex items-center gap-2 text-sm">
        <Loader2 className="size-4 animate-spin" aria-hidden />
        {t("iot.devices.flashUnit.identifying")}
      </p>
    );
  }

  function renderPortStep() {
    return (
      <div className="space-y-3">
        <p className="text-muted-foreground text-xs">{t("iot.devices.flashUnit.plugIn")}</p>
        <FirmwareAmbitAdapterNote family={family} />
        <Button onClick={handleChoosePort} disabled={!canChoosePort}>
          <Usb className="mr-2 size-4" aria-hidden />
          {t("iot.devices.firmware.flash.choosePort")}
        </Button>
        {isIdentifying && renderIdentifying()}
        {foundNoUnit(state) && renderNoUnit(state)}
      </div>
    );
  }

  function renderUnit(unit: IdentifiedUnit) {
    const { mac } = unit.port;

    function handleKeep(open: boolean) {
      if (!open) {
        goOn(unit);
      }
    }

    return (
      <div className="space-y-4">
        <p className="text-sm">{t("iot.devices.flashUnit.identified", { mac })}</p>
        <fieldset disabled={!canChoosePort} className="min-w-0">
          {/* Another unit starts over: nothing of this one's flash is one of another's. */}
          <FlashUnitMatch
            key={mac}
            family={family}
            port={unit.port}
            mac={mac}
            onChoosePort={handleChoosePort}
            onHeldChange={onHeldChange}
            onFlashingChange={onFlashingChange}
          />
        </fieldset>
        {isIdentifying && renderIdentifying()}
        {next !== undefined && foundNoUnit(next) && renderNoUnit(next)}
        <CredentialConfirmDialog
          open={next?.kind === "other"}
          onOpenChange={handleKeep}
          title={t("iot.devices.flashUnit.loseImageTitle")}
          description={t("iot.devices.flashUnit.loseImage", {
            mac,
            next: next?.kind === "other" ? next.unit.port.mac : "",
          })}
          actionLabel={t("iot.devices.flashUnit.loseImageAction")}
          pending={false}
          onConfirm={handleGoOn}
        />
      </div>
    );
  }

  if (!hasSerial) {
    return (
      <p className="text-muted-foreground text-sm">{t("iot.devices.firmware.flash.noSerial")}</p>
    );
  }

  return state.kind === "identified" ? renderUnit(state) : renderPortStep();
}
