"use client";

import type { UploadedImages } from "@/hooks/iot/useBenchFlash/flash-release-loader";
import { useBenchFlash } from "@/hooks/iot/useBenchFlash/useBenchFlash";
import type { BenchFlashRelease } from "@/hooks/iot/useBenchFlash/useBenchFlash";
import { useIotFirmwareReleases } from "@/hooks/iot/useIotFirmwareReleases/useIotFirmwareReleases";
import { useState } from "react";
import type { ChangeEvent } from "react";

import type { FirmwareRelease } from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import type { BootloaderEntry, BootloaderExit, FlashFamily } from "@repo/iot";
import { FLASH_FAMILIES, FLASH_FAMILY_SPECS, isFlashFamily } from "@repo/iot";
import { Button } from "@repo/ui/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@repo/ui/components/card";
import { Label } from "@repo/ui/components/label";
import { Progress } from "@repo/ui/components/progress";

import { FlashFileField } from "./flash-file-field";
import { FlashOutcome } from "./flash-outcome";

const ENTRIES: BootloaderEntry[] = ["usb-jtag-serial", "classic", "boot-button"];
const EXITS: BootloaderExit[] = ["rts-pulse", "run-user-code", "watchdog"];

const isEntry = (value: string): value is BootloaderEntry =>
  ENTRIES.some((entry) => entry === value);
const isExit = (value: string): value is BootloaderExit => EXITS.some((exit) => exit === value);

function ReleaseOption({ release }: { release: FirmwareRelease }) {
  return (
    <option value={release.version}>
      {release.version}
      {release.latest ? " (latest)" : ""}
    </option>
  );
}

/**
 * A bench prototype: pick a family, a release and a port, then flash, verify and identify the
 * unit, and show what the bench needs to write down.
 */
export function BenchFlasher() {
  const [family, setFamily] = useState<FlashFamily>("minipar");
  const [version, setVersion] = useState("");
  const [uploads, setUploads] = useState<UploadedImages>({});
  const [extras, setExtras] = useState<UploadedImages>({});
  const [entry, setEntry] = useState<BootloaderEntry>(FLASH_FAMILY_SPECS.minipar.entry);
  const [exit, setExit] = useState<BootloaderExit>(FLASH_FAMILY_SPECS.minipar.exit);
  const { stage, progress, log, outcome, portReturn, error, flash } = useBenchFlash();

  const spec = FLASH_FAMILY_SPECS[family];
  const usesUploads = family === "minipar";
  const releases = useIotFirmwareReleases(family, { enabled: !usesUploads });
  const isBusy = stage === "loading" || stage === "flashing" || stage === "identifying";
  const percent = progress && progress.total > 0 ? (100 * progress.written) / progress.total : 0;

  function handleFamily(event: ChangeEvent<HTMLSelectElement>) {
    const next = event.target.value;
    if (!isFlashFamily(next)) {
      return;
    }
    setFamily(next);
    setVersion("");
    setUploads({});
    setExtras({});
    setEntry(FLASH_FAMILY_SPECS[next].entry);
    setExit(FLASH_FAMILY_SPECS[next].exit);
  }

  function handleVersion(event: ChangeEvent<HTMLSelectElement>) {
    setVersion(event.target.value);
  }

  function handleEntry(event: ChangeEvent<HTMLSelectElement>) {
    if (isEntry(event.target.value)) {
      setEntry(event.target.value);
    }
  }

  function handleExit(event: ChangeEvent<HTMLSelectElement>) {
    if (isExit(event.target.value)) {
      setExit(event.target.value);
    }
  }

  function pickUpload(offset: number, file: File | undefined) {
    setUploads((current) => ({ ...current, [offset]: file }));
  }

  function pickExtra(offset: number, file: File | undefined) {
    setExtras((current) => ({ ...current, [offset]: file }));
  }

  function releaseToFlash(): BenchFlashRelease {
    if (usesUploads) {
      return { kind: "uploads", uploads };
    }
    const chosen = releases.data?.releases.find((release) => release.version === version);
    return {
      kind: "github",
      version,
      assetNames: chosen?.assets.map((asset) => asset.name) ?? [],
    };
  }

  function handleFlash() {
    void flash({ family, release: releaseToFlash(), extras, entry, exit });
  }

  return (
    <div className="max-w-3xl space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Flash a unit at the bench (prototype)</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 text-sm">
          <div className="grid gap-1">
            <Label htmlFor="flash-family">Family</Label>
            <select id="flash-family" value={family} onChange={handleFamily}>
              {FLASH_FAMILIES.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
            <p className="text-muted-foreground">
              {spec.chip}, {spec.useStub ? "stub" : "no stub"}, {spec.baudRate} baud.
            </p>
          </div>

          {usesUploads ? (
            spec.regions.map((region) => (
              <FlashFileField
                key={region.offset}
                label={region.name}
                offset={region.offset}
                onPick={pickUpload}
              />
            ))
          ) : (
            <div className="grid gap-1">
              <Label htmlFor="flash-release">Release</Label>
              <select id="flash-release" value={version} onChange={handleVersion}>
                <option value="">Choose a release</option>
                {releases.data?.releases.map((release) => (
                  <ReleaseOption key={release.version} release={release} />
                ))}
              </select>
              {releases.error && <p className="text-destructive">{releases.error.message}</p>}
            </div>
          )}

          {spec.optionalRegions.map((region) => (
            <FlashFileField
              key={region.offset}
              label={`${region.name} image (optional)`}
              offset={region.offset}
              onPick={pickExtra}
            />
          ))}

          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-1">
              <Label htmlFor="flash-entry">Reset into the bootloader</Label>
              <select id="flash-entry" value={entry} onChange={handleEntry}>
                {ENTRIES.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="flash-exit">Leave the bootloader by</Label>
              <select id="flash-exit" value={exit} onChange={handleExit}>
                {EXITS.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <Button onClick={handleFlash} disabled={isBusy}>
            Choose port and flash
          </Button>

          {stage !== "idle" && (
            <p>
              {stage}
              {progress ? `: ${progress.image} ${progress.written} of ${progress.total} bytes` : ""}
            </p>
          )}
          {stage === "flashing" && <Progress value={percent} />}
          {error && <p className="text-destructive">{error}</p>}
        </CardContent>
      </Card>

      {outcome && <FlashOutcome outcome={outcome} portReturn={portReturn} />}

      {log.length > 0 && (
        <pre className="bg-muted max-h-80 overflow-auto rounded p-3 text-xs">{log.join("\n")}</pre>
      )}
    </div>
  );
}
