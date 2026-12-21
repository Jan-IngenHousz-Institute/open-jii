"use client";

import { useCallback, useState } from "react";

import { FLASH_FAMILY_SPECS } from "@repo/iot";
import type { FlashFamily } from "@repo/iot";
import { EsptoolBootloader } from "@repo/iot/flash/web/esptool-bootloader";
import type { SerialPort } from "@repo/iot/transport/web";

import { BenchIdentification } from "./bench-identification";
import type { IdentificationRefusal } from "./bench-identification";

export type BenchIdentificationState =
  | { kind: "idle" }
  | { kind: "identifying" }
  | { kind: "identified"; port: SerialPort; mac: string }
  | { kind: "refused"; refusal: IdentificationRefusal };

/**
 * Chooses a bench port and identifies the unit on it in its bootloader. The port stays with the
 * caller, so whatever follows runs on it without the chooser opening again.
 */
export function useBenchIdentification(family: FlashFamily) {
  const [state, setState] = useState<BenchIdentificationState>({ kind: "idle" });
  const [isChoosingPort, setIsChoosingPort] = useState(false);

  const identify = useCallback(async () => {
    setIsChoosingPort(true);
    const port = await navigator.serial?.requestPort().catch(() => undefined);
    setIsChoosingPort(false);

    // A closed chooser leaves whatever was there before.
    if (port === undefined) {
      return;
    }

    setState({ kind: "identifying" });
    const spec = FLASH_FAMILY_SPECS[family];
    const identity = await new BenchIdentification(new EsptoolBootloader(port, spec), spec).run();

    setState(
      identity.outcome === "identified"
        ? { kind: "identified", port, mac: identity.mac }
        : { kind: "refused", refusal: identity.refusal },
    );
  }, [family]);

  return { state, isChoosingPort, identify };
}
