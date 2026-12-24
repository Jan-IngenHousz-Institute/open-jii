"use client";

import { TabBodyHeader } from "@/components/iot-devices/tab-body-header";
import type { BenchFlashFamily } from "@/util/firmware-family";
import { useState } from "react";

import { useTranslation } from "@repo/i18n";

import { FlashUnitFamilySelect } from "./flash-unit-family-select";
import { FlashUnitIdentify } from "./flash-unit-identify";

/** Flashes a unit plugged into the bench computer, registering it on the way if nobody did. */
export function FlashUnitContent() {
  const { t } = useTranslation("iot");
  const [family, setFamily] = useState<BenchFlashFamily>("ambit");
  const [holdsImage, setHoldsImage] = useState(false);
  const [isFlashing, setIsFlashing] = useState(false);

  return (
    <div className="max-w-3xl">
      <TabBodyHeader
        title={t("iot.devices.flashUnit.title")}
        description={t("iot.devices.flashUnit.description")}
      />

      <div className="space-y-6">
        <FlashUnitFamilySelect
          value={family}
          holdsImage={holdsImage}
          isFlashing={isFlashing}
          onChange={setFamily}
        />
        {/* Another family starts over: a unit identified for one is not one of another's. */}
        <FlashUnitIdentify
          key={family}
          family={family}
          holdsImage={holdsImage}
          onHeldChange={setHoldsImage}
          onFlashingChange={setIsFlashing}
        />
      </div>
    </div>
  );
}
