"use client";

import type { BenchFlashRecord, BenchFlashResult } from "@/hooks/iot/useBenchFlash/bench-flash";
import { orpc, orpcClient } from "@/lib/orpc";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";

import type { IssueIotSettingsImageBody } from "@repo/api/domains/iot/iot.schema";
import type { FlashImage } from "@repo/iot";

import { CertificateWatch } from "./certificate-watch";
import type { CertificateFate } from "./certificate-watch";

/** The settings image as the backend built it, held in memory until the unit takes it. */
export interface HeldSettingsImage {
  thingName: string;
  /** The credentials write the issue started, which a retry names. */
  issuedWriteId: string;
  /** The name of the network the image holds, without its password. */
  networkName: string;
  image: FlashImage;
}

/** Why no settings image came back, and what became of the device's certificate. */
export interface IssueFailure {
  error: unknown;
  certificate: CertificateFate;
}

const SETTINGS_IMAGE_NAME = "settings";

function decodeBase64(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
}

/**
 * Issues an Ambyte's credentials and settings image once, and holds the bytes for the flash and
 * its retries. The image carries the private key and the Wi-Fi password, so it never reaches a
 * query cache, storage or a log: the request is a plain call, and the bytes live in this state.
 * The first write finishes the credentials row the request started; a retry starts its own.
 */
export function useAmbyteSettingsImage(deviceId: string) {
  const queryClient = useQueryClient();
  const [held, setHeld] = useState<HeldSettingsImage | null>(null);
  const [issueFailure, setIssueFailure] = useState<IssueFailure | null>(null);
  const [isIssuing, setIsIssuing] = useState(false);
  const firstWriteRef = useRef<string | null>(null);

  const issue = useCallback(
    async (body: IssueIotSettingsImageBody): Promise<HeldSettingsImage | null> => {
      setIsIssuing(true);
      setIssueFailure(null);
      const watch = await CertificateWatch.start(deviceId);

      try {
        const answer = await orpcClient.iot.issueIotSettingsImage({ deviceId, ...body });
        firstWriteRef.current = answer.credentialsWriteId;

        const image: HeldSettingsImage = {
          thingName: answer.thingName,
          issuedWriteId: answer.credentialsWriteId,
          networkName: body.network.ssid,
          image: {
            name: SETTINGS_IMAGE_NAME,
            offset: answer.offset,
            data: decodeBase64(answer.image),
          },
        };
        setHeld(image);
        return image;
      } catch (error) {
        setIssueFailure({ error, certificate: await watch.fateAfter(error) });
        return null;
      } finally {
        setIsIssuing(false);
        // The device is active and onboarded now, or was refused; either way its page re-reads it.
        await queryClient.invalidateQueries({ queryKey: orpc.iot.getIotDevice.key() });
      }
    },
    [deviceId, queryClient],
  );

  /** The credentials row of the next write of the held image. */
  const credentialsRecord = useCallback(
    (image: HeldSettingsImage): BenchFlashRecord => {
      let writeId: string | null = null;

      return {
        start: async () => {
          const first = firstWriteRef.current;
          firstWriteRef.current = null;

          writeId =
            first ??
            (
              await orpcClient.iot.startDeviceCredentialsWrite({
                deviceId,
                retriedWriteId: image.issuedWriteId,
              })
            ).id;
        },
        finish: async (result: BenchFlashResult) => {
          if (writeId === null) {
            throw new Error("The credentials write was finished before it was started");
          }

          await orpcClient.iot.finishDeviceCredentialsWrite({
            deviceId,
            writeId,
            ...(result.outcome === "failed"
              ? { outcome: "failed", failure: result.failure }
              : { outcome: "succeeded" }),
          });
          await queryClient.invalidateQueries({ queryKey: orpc.iot.getIotDevice.key() });
        },
      };
    },
    [deviceId, queryClient],
  );

  /** Drops the bytes once the unit took them, so nothing outlives the flash that needed it. */
  const drop = useCallback(() => {
    setHeld(null);
    firstWriteRef.current = null;
  }, []);

  return { held, issue, isIssuing, issueFailure, credentialsRecord, drop };
}
