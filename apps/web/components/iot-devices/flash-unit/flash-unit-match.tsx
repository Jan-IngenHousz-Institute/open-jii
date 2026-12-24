"use client";

import type { ResetPort } from "@/hooks/iot/useBenchFlash/serial-unit-restart";
import { useUnitOnPort } from "@/hooks/iot/useUnitOnPort/useUnitOnPort";
import type { BenchFlashFamily } from "@/util/firmware-family";
import { Loader2 } from "lucide-react";
import { useState } from "react";

import type { IotDevice } from "@repo/api/domains/iot/iot.schema";
import { useTranslation } from "@repo/i18n";

import { UnitLookupFailed } from "../unit-lookup-failed";
import { FlashUnitDevice } from "./flash-unit-device";
import { FlashUnitNextPort } from "./flash-unit-next-port";
import { FlashUnitRegister } from "./flash-unit-register";

interface FlashUnitMatchProps {
  family: BenchFlashFamily;
  port: ResetPort;
  mac: string;
  onChoosePort: () => void;
  onHeldChange: (holdsImage: boolean) => void;
  onFlashingChange: (isFlashing: boolean) => void;
}

/** The device the identified unit is registered as, found by its family and MAC. */
export function FlashUnitMatch({
  family,
  port,
  mac,
  onChoosePort,
  onHeldChange,
  onFlashingChange,
}: FlashUnitMatchProps) {
  const { t } = useTranslation("iot");
  const { unit, retry } = useUnitOnPort(mac, family);
  const [registered, setRegistered] = useState<IotDevice | null>(null);

  // A unit registered here is flashed at once, without waiting for the lookup to learn of it.
  const device = registered ?? (unit.kind === "registered" ? unit.device : null);

  function renderLookup() {
    if (unit.kind === "failed") {
      return (
        <div className="space-y-4">
          <UnitLookupFailed onRetry={retry} />
          <FlashUnitNextPort onChoosePort={onChoosePort} />
        </div>
      );
    }

    if (unit.kind === "unregistered") {
      return (
        <div className="space-y-4">
          <FlashUnitRegister
            family={family}
            serial={unit.serial}
            possibleDevices={unit.uncomparable}
            onRegistered={setRegistered}
          />
          <FlashUnitNextPort onChoosePort={onChoosePort} />
        </div>
      );
    }

    return (
      <p role="status" className="text-muted-foreground flex items-center gap-2 text-sm">
        <Loader2 className="size-4 animate-spin" aria-hidden />
        {t("iot.devices.flashUnit.lookingUp")}
      </p>
    );
  }

  if (device !== null) {
    return (
      <FlashUnitDevice
        family={family}
        device={device}
        port={port}
        onChoosePort={onChoosePort}
        onHeldChange={onHeldChange}
        onFlashingChange={onFlashingChange}
      />
    );
  }

  return renderLookup();
}
