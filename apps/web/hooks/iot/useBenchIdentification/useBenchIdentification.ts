"use client";

import type { ResetPort } from "@/hooks/iot/useBenchFlash/serial-unit-restart";
import { WebSerialAccess } from "@/hooks/iot/useBenchFlash/web-serial-access";
import { useCallback, useState } from "react";

import { FLASH_FAMILY_SPECS } from "@repo/iot";
import type { FlashFamily } from "@repo/iot";
import { EsptoolBootloader } from "@repo/iot/flash/web/esptool-bootloader";

import { BenchIdentification } from "./bench-identification";
import type { IdentificationRefusal } from "./bench-identification";

export type BenchIdentificationState =
  | { kind: "idle" }
  | { kind: "identifying" }
  | { kind: "identified"; port: ResetPort; mac: string }
  | { kind: "refused"; refusal: IdentificationRefusal };

const serialAccess = new WebSerialAccess();

/**
 * Chooses a bench port and identifies the unit on it in its bootloader. The port stays with the
 * caller, so whatever follows runs on it without the chooser opening again. The unit is reset
 * out afterwards, so the port goes with the ports granted before that reset.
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
    const grantedBefore = await serialAccess.grantedPorts();
    const spec = FLASH_FAMILY_SPECS[family];
    const identity = await new BenchIdentification(new EsptoolBootloader(port, spec), spec).run();

    setState(
      identity.outcome === "identified"
        ? { kind: "identified", port: { port, grantedBefore }, mac: identity.mac }
        : { kind: "refused", refusal: identity.refusal },
    );
  }, [family]);

  return { state, isChoosingPort, identify };
}
