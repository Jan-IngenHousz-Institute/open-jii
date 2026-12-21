"use client";

import type { BenchFlashFamily } from "@/util/firmware-family";
import { getSensorFamilyLabel } from "@/util/sensor-family";

import type { FirmwareRelease } from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import { useTranslation } from "@repo/i18n";
import { Label } from "@repo/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";
import { Skeleton } from "@repo/ui/components/skeleton";

interface GroupBenchFlashReleaseSelectProps {
  family: BenchFlashFamily;
  /** The family's releases a bench can flash, newest first; undefined while they load. */
  releases: FirmwareRelease[] | undefined;
  isError: boolean;
  /** The picked tag, or null when the family's members are to be skipped. */
  picked: string | null;
  disabled: boolean;
  onPick: (family: BenchFlashFamily, tag: string | null) => void;
}

const NONE = "none";

/** One release for every member of a family in the run. */
export function GroupBenchFlashReleaseSelect({
  family,
  releases,
  isError,
  picked,
  disabled,
  onPick,
}: GroupBenchFlashReleaseSelectProps) {
  const { t } = useTranslation("iot");
  const productName = getSensorFamilyLabel(family);
  const id = `group-bench-flash-release-${family}`;

  function handleChange(value: string) {
    onPick(family, value === NONE ? null : value);
  }

  function renderOption(release: FirmwareRelease) {
    return (
      <SelectItem key={release.version} value={release.version}>
        {release.version}
        {release.prerelease && ` · ${t("iot.devices.firmware.prerelease")}`}
      </SelectItem>
    );
  }

  if (isError) {
    return (
      <p className="text-destructive text-sm">
        {t("iot.groups.bench.flash.releasesLoadError", { productName })}
      </p>
    );
  }

  if (releases === undefined) {
    return <Skeleton className="h-9 w-full rounded-md" />;
  }

  if (releases.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        {t("iot.groups.bench.flash.releaseUnflashable", { productName })}
      </p>
    );
  }

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{t("iot.groups.bench.flash.releaseLabel", { productName })}</Label>
      <Select value={picked ?? NONE} onValueChange={handleChange} disabled={disabled}>
        <SelectTrigger id={id} className="w-full sm:w-64">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {releases.map(renderOption)}
          <SelectItem value={NONE}>{t("iot.groups.bench.flash.releaseNone")}</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}
