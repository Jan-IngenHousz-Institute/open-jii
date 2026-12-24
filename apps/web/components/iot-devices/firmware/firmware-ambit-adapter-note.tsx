import { useTranslation } from "@repo/i18n";
import type { FlashFamily } from "@repo/iot";

interface FirmwareAmbitAdapterNoteProps {
  family: FlashFamily;
}

/** An Ambit's console is on its serial adapter alone, so a flash on another port never ends. */
export function FirmwareAmbitAdapterNote({ family }: FirmwareAmbitAdapterNoteProps) {
  const { t } = useTranslation("iot");

  if (family !== "ambit") {
    return null;
  }

  return (
    <p className="text-muted-foreground text-xs">{t("iot.devices.firmware.flash.ambitAdapter")}</p>
  );
}
