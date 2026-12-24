"use client";

import { CredentialConfirmDialog } from "@/components/iot-devices/credential-confirm-dialog";
import type { IdentificationRefusal } from "@/hooks/iot/useBenchIdentification/bench-identification";
import { useBenchIdentification } from "@/hooks/iot/useBenchIdentification/useBenchIdentification";
import type { IdentifiedUnit } from "@/hooks/iot/useBenchIdentification/useBenchIdentification";
import { useIotBrowserSupport } from "@/hooks/iot/useIotBrowserSupport";
import { useLocale } from "@/hooks/useLocale";
import { describeReason } from "@/util/apiError";
import type { BenchFlashFamily } from "@/util/firmware-family";
import { Loader2, Usb } from "lucide-react";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

import { FlashUnitMatch } from "./flash-unit-match";

interface FlashUnitIdentifyProps {
  family: BenchFlashFamily;
  /** A settings image issued for the identified unit is in memory only. */
  holdsImage: boolean;
  onHeldChange: (holdsImage: boolean) => void;
}

/**
 * Chooses a unit's port and reads the unit in its bootloader, before anything else, and again for
 * every port chosen after it. A unit whose settings image is held stays until its own port is
 * found, or the operator gives the image up for the unit that is there.
 */
export function FlashUnitIdentify({ family, holdsImage, onHeldChange }: FlashUnitIdentifyProps) {
  const { t } = useTranslation("iot");
  const locale = useLocale();
  const { serial: hasSerial } = useIotBrowserSupport(family);
  const { state, isChoosingPort, identify, identifyKeeping, goOn } = useBenchIdentification(family);

  const next = state.kind === "identified" ? state.next : undefined;
  const isIdentifying = state.kind === "identifying" || next?.kind === "identifying";
  const canChoosePort = !isChoosingPort && !isIdentifying;

  function handleChoosePort() {
    void (state.kind === "identified" && holdsImage ? identifyKeeping(state) : identify());
  }

  function handleGoOn() {
    if (next?.kind === "other") {
      onHeldChange(false);
      goOn(next.unit);
    }
  }

  function renderRefusal(refusal: IdentificationRefusal) {
    return (
      <p role="alert" className="text-destructive text-sm">
        {describeReason(refusal.code, refusal.values, t, locale) ?? refusal.code}
      </p>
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
        <Button onClick={handleChoosePort} disabled={!canChoosePort}>
          <Usb className="mr-2 size-4" aria-hidden />
          {t("iot.devices.firmware.flash.choosePort")}
        </Button>
        {isIdentifying && renderIdentifying()}
        {state.kind === "refused" && renderRefusal(state.refusal)}
      </div>
    );
  }

  function renderUnit(unit: IdentifiedUnit) {
    function handleKeep(open: boolean) {
      if (!open) {
        goOn(unit);
      }
    }

    return (
      <div className="space-y-4">
        <p className="text-sm">{t("iot.devices.flashUnit.identified", { mac: unit.mac })}</p>
        <fieldset disabled={!canChoosePort} className="min-w-0">
          {/* Another unit starts over: nothing of this one's flash is one of another's. */}
          <FlashUnitMatch
            key={unit.mac}
            family={family}
            port={unit.port}
            mac={unit.mac}
            onChoosePort={handleChoosePort}
            onHeldChange={onHeldChange}
          />
        </fieldset>
        {isIdentifying && renderIdentifying()}
        {next?.kind === "refused" && renderRefusal(next.refusal)}
        <CredentialConfirmDialog
          open={next?.kind === "other"}
          onOpenChange={handleKeep}
          title={t("iot.devices.flashUnit.loseImageTitle")}
          description={t("iot.devices.flashUnit.loseImage", {
            mac: unit.mac,
            next: next?.kind === "other" ? next.unit.mac : "",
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
