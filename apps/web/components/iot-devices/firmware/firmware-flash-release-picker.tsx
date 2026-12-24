"use client";

import type { FlashChoice } from "@/util/firmware-family";

import type { FirmwareRelease } from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import { useTranslation } from "@repo/i18n";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";

interface FirmwareFlashReleasePickerProps {
  releases: FirmwareRelease[];
  picked: FirmwareRelease | undefined;
  choice: FlashChoice | undefined;
  running: string | null;
  onPick: (tag: string) => void;
}

export function FirmwareFlashReleasePicker({
  releases,
  picked,
  choice,
  running,
  onPick,
}: FirmwareFlashReleasePickerProps) {
  const { t } = useTranslation("iot");

  function renderOption(release: FirmwareRelease) {
    return (
      <SelectItem key={release.version} value={release.version}>
        {release.version}
        {release.prerelease && ` · ${t("iot.devices.firmware.prerelease")}`}
      </SelectItem>
    );
  }

  function renderVerdict() {
    if (picked === undefined || running === null) {
      return null;
    }
    if (choice === "reflash") {
      return (
        <p className="text-muted-foreground text-sm">
          {t("iot.devices.firmware.flash.reflashHint", { version: running })}
        </p>
      );
    }
    if (choice === "fallback") {
      return (
        <p className="text-muted-foreground text-sm">
          {t("iot.devices.firmware.flash.fallbackHint", { version: picked.version, running })}
        </p>
      );
    }
    if (choice === "older") {
      return (
        <p className="text-destructive text-sm">
          {t("iot.devices.firmware.flash.olderRefused", { version: picked.version, running })}
        </p>
      );
    }
    return null;
  }

  return (
    <div className="space-y-2">
      <Select value={picked?.version ?? ""} onValueChange={onPick}>
        <SelectTrigger aria-label={t("iot.devices.firmware.flash.release")}>
          <SelectValue placeholder={t("iot.devices.firmware.flash.pickRelease")} />
        </SelectTrigger>
        <SelectContent>{releases.map(renderOption)}</SelectContent>
      </Select>
      {renderVerdict()}
    </div>
  );
}
