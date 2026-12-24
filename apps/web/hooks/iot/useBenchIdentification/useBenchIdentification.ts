"use client";

import type { ResetPort } from "@/hooks/iot/useBenchFlash/serial-unit-restart";
import { WebSerialAccess } from "@/hooks/iot/useBenchFlash/web-serial-access";
import { useCallback, useState } from "react";

import { serialsMatch } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { FLASH_FAMILY_SPECS } from "@repo/iot";
import type { FlashFamily } from "@repo/iot";
import { EsptoolBootloader } from "@repo/iot/flash/web/esptool-bootloader";
import type { SerialPort } from "@repo/iot/transport/web";

import { BenchIdentification } from "./bench-identification";
import type { IdentificationRefusal } from "./bench-identification";

export interface IdentifiedUnit {
  port: ResetPort;
  mac: string;
}

interface RefusedUnit {
  kind: "refused";
  refusal: IdentificationRefusal;
}

/** What a port chosen while the identified unit is kept came to. */
export type NextUnit =
  | { kind: "identifying" }
  | { kind: "other"; unit: IdentifiedUnit }
  | RefusedUnit;

export type BenchIdentificationState =
  | { kind: "idle" }
  | { kind: "identifying" }
  | ({ kind: "identified"; next?: NextUnit } & IdentifiedUnit)
  | RefusedUnit;

/**
 * Chooses a bench port and identifies the unit on it in its bootloader. The port stays with the
 * caller, so whatever follows runs on it without the chooser opening again. The unit is reset
 * out afterwards, so the port goes with the ports granted before that reset.
 */
export function useBenchIdentification(family: FlashFamily) {
  const [state, setState] = useState<BenchIdentificationState>({ kind: "idle" });
  const [isChoosingPort, setIsChoosingPort] = useState(false);

  /** Undefined when the chooser was closed, which leaves whatever was there before. */
  const choosePort = useCallback(async (): Promise<SerialPort | undefined> => {
    setIsChoosingPort(true);
    const port = await navigator.serial?.requestPort().catch(() => undefined);
    setIsChoosingPort(false);
    return port;
  }, []);

  const readUnit = useCallback(
    async (port: SerialPort): Promise<({ kind: "identified" } & IdentifiedUnit) | RefusedUnit> => {
      const grantedBefore = await WebSerialAccess.grantedPorts();
      const spec = FLASH_FAMILY_SPECS[family];
      const identity = await new BenchIdentification(new EsptoolBootloader(port, spec), spec).run();

      return identity.outcome === "identified"
        ? { kind: "identified", port: { port, grantedBefore }, mac: identity.mac }
        : { kind: "refused", refusal: identity.refusal };
    },
    [family],
  );

  /** Whatever unit was identified before is dropped the moment a port is chosen. */
  const identify = useCallback(async () => {
    const port = await choosePort();
    if (port !== undefined) {
      setState({ kind: "identifying" });
      setState(await readUnit(port));
    }
  }, [choosePort, readUnit]);

  /** Keeps the identified unit until its own port is found, or `goOn` takes the other one. */
  const identifyKeeping = useCallback(
    async (kept: IdentifiedUnit) => {
      const port = await choosePort();
      if (port === undefined) {
        return;
      }

      const showNext = (next: NextUnit) =>
        setState({ kind: "identified", port: kept.port, mac: kept.mac, next });

      showNext({ kind: "identifying" });
      const read = await readUnit(port);
      if (read.kind === "refused") {
        showNext(read);
        return;
      }

      const isSameUnit = serialsMatch(read.mac, kept.mac, family);
      if (isSameUnit) {
        setState(read);
      } else {
        showNext({ kind: "other", unit: read });
      }
    },
    [choosePort, family, readUnit],
  );

  const goOn = useCallback(({ port, mac }: IdentifiedUnit) => {
    setState({ kind: "identified", port, mac });
  }, []);

  return { state, isChoosingPort, identify, identifyKeeping, goOn };
}
