"use client";

import type { BenchFlashFamily } from "@/util/firmware-family";
import { getSensorFamilyLabel } from "@/util/sensor-family";

import type { FirmwareRelease } from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { EmptyState } from "@repo/ui/components/empty-state";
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
  /** Null keeps the release each unit runs, rather than skipping the family's members. */
  keepsRunning: boolean;
  isError: boolean;
  /** The picked tag, or null for no release. */
  picked: string | null;
  disabled: boolean;
  onPick: (family: BenchFlashFamily, tag: string | null) => void;
  onRetry: (family: BenchFlashFamily) => void;
}

const NONE = "none";

/** One release for every member of a family in the run. */
export function GroupBenchFlashReleaseSelect({
  family,
  releases,
  keepsRunning,
  isError,
  picked,
  disabled,
  onPick,
  onRetry,
}: GroupBenchFlashReleaseSelectProps) {
  const { t } = useTranslation("iot");
  const productName = getSensorFamilyLabel(family);
  const id = `group-bench-flash-release-${family}`;
  const noneLabel = keepsRunning
    ? t("iot.groups.bench.credentials.keepRunning")
    : t("iot.groups.bench.flash.releaseNone");
  const hasNoRelease = releases?.length === 0 && !keepsRunning;

  function handleChange(value: string) {
    onPick(family, value === NONE ? null : value);
  }

  function handleRetry() {
    onRetry(family);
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
      <EmptyState
        size="inline"
        variant="error"
        description={t("iot.groups.bench.flash.releasesLoadError", { productName })}
        action={
          <Button variant="outline" size="sm" onClick={handleRetry}>
            {t("iot.onboarding.retry")}
          </Button>
        }
      />
    );
  }

  if (releases === undefined) {
    return <Skeleton className="h-9 w-full rounded-md" />;
  }

  if (hasNoRelease) {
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
          <SelectItem value={NONE}>{noneLabel}</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}
