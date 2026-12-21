"use client";

import { useCallback, useState } from "react";

import type { BootloaderEntry, BootloaderExit, FlashFamily, FlashImage } from "@repo/iot";
import { FlashPlan } from "@repo/iot";
import { EsptoolFlasher } from "@repo/iot/flash/web";
import type { FlashOutcome, FlashProgress } from "@repo/iot/flash/web";

import { FlashReleaseLoader } from "./flash-release-loader";
import type { UploadedImages } from "./flash-release-loader";
import { PortReturnCheck } from "./port-return-check";
import type { PortReturn } from "./port-return-check";

export type BenchFlashStage = "idle" | "loading" | "flashing" | "identifying" | "done" | "failed";

export type BenchFlashRelease =
  | { kind: "uploads"; uploads: UploadedImages }
  | { kind: "github"; version: string; assetNames: string[] };

export interface BenchFlashRequest {
  family: FlashFamily;
  release: BenchFlashRelease;
  /** Per-unit images an Ambyte session adds, such as its settings image at 0x9000. */
  extras: UploadedImages;
  entry: BootloaderEntry;
  exit: BootloaderExit;
}

const LOG_LIMIT = 400;

async function loadImages(request: BenchFlashRequest): Promise<FlashImage[]> {
  const extras = await FlashReleaseLoader.fromUploads(request.family, request.extras);

  if (request.release.kind === "uploads") {
    return [
      ...(await FlashReleaseLoader.fromUploads(request.family, request.release.uploads)),
      ...extras,
    ];
  }

  const release =
    request.family === "ambyte"
      ? await FlashReleaseLoader.fromAmbyteRelease(
          request.release.version,
          request.release.assetNames,
        )
      : await FlashReleaseLoader.fromAmbitRelease(request.release.version);

  return [...release, ...extras];
}

/**
 * One bench flash: ask for a port, load the release, check it against the family, write and
 * verify, then open the port again and identify the unit.
 */
export function useBenchFlash() {
  const [stage, setStage] = useState<BenchFlashStage>("idle");
  const [progress, setProgress] = useState<FlashProgress>();
  const [log, setLog] = useState<string[]>([]);
  const [outcome, setOutcome] = useState<FlashOutcome>();
  const [portReturn, setPortReturn] = useState<PortReturn>();
  const [error, setError] = useState<string>();

  const appendLog = useCallback((line: string) => {
    setLog((lines) => [...lines, line].slice(-LOG_LIMIT));
  }, []);

  const flash = useCallback(
    async (request: BenchFlashRequest) => {
      setStage("loading");
      setProgress(undefined);
      setLog([]);
      setOutcome(undefined);
      setPortReturn(undefined);
      setError(undefined);

      try {
        // The chooser needs the click's user activation, which a release download would outlast.
        const port = await navigator.serial?.requestPort();
        if (!port) {
          throw new Error("This browser offers no Web Serial port");
        }

        const plan = FlashPlan.for(request.family, await loadImages(request));
        appendLog(
          `Plan: ${plan.images.map((image) => `${image.name} at 0x${image.offset.toString(16)}`).join(", ")}`,
        );

        setStage("flashing");
        const flashed = await new EsptoolFlasher(port).flash(plan, {
          entry: request.entry,
          exit: request.exit,
          onProgress: setProgress,
          onLog: appendLog,
        });
        setOutcome(flashed);

        setStage("identifying");
        setPortReturn(await new PortReturnCheck(request.family, port).run());
        setStage("done");
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : String(caught));
        setStage("failed");
      }
    },
    [appendLog],
  );

  return { stage, progress, log, outcome, portReturn, error, flash };
}
