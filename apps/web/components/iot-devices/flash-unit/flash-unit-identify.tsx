"use client";

import { FirmwareAmbitAdapterNote } from "@/components/iot-devices/firmware/firmware-ambit-adapter-note";
import type { IdentificationRefusal } from "@/hooks/iot/useBenchIdentification/bench-identification";
import { useBenchIdentification } from "@/hooks/iot/useBenchIdentification/useBenchIdentification";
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
}

/** Chooses the unit's port once and reads the unit in its bootloader, before anything else. */
export function FlashUnitIdentify({ family }: FlashUnitIdentifyProps) {
  const { t } = useTranslation("iot");
  const locale = useLocale();
  const { serial: hasSerial } = useIotBrowserSupport(family);
  const { state, isChoosingPort, identify } = useBenchIdentification(family);

  const isIdentifying = state.kind === "identifying";
  const canChoosePort = !isChoosingPort && !isIdentifying;

  function handleChoosePort() {
    void identify();
  }

  function renderRefusal(refusal: IdentificationRefusal) {
    return (
      <p role="alert" className="text-destructive text-sm">
        {describeReason(refusal.code, refusal.values, t, locale) ?? refusal.code}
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
        {isIdentifying && (
          <p role="status" className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            {t("iot.devices.flashUnit.identifying")}
          </p>
        )}
        {state.kind === "refused" && renderRefusal(state.refusal)}
      </div>
    );
  }

  if (!hasSerial) {
    return (
      <p className="text-muted-foreground text-sm">{t("iot.devices.firmware.flash.noSerial")}</p>
    );
  }

  if (state.kind === "identified") {
    return (
      <div className="space-y-4">
        <p className="text-sm">{t("iot.devices.flashUnit.identified", { mac: state.mac })}</p>
        <FlashUnitMatch family={family} port={state.port} mac={state.mac} />
      </div>
    );
  }

  return renderPortStep();
}
