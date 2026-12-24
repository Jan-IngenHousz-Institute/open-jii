"use client";

import { BenchFlashSession } from "@/hooks/iot/useBenchFlash/bench-flash-session";
import type { ResetPort } from "@/hooks/iot/useBenchFlash/serial-unit-restart";
import { WebSerialAccess } from "@/hooks/iot/useBenchFlash/web-serial-access";
import type { NamedFamily, PortFailure } from "@/hooks/iot/useBenchFlash/web-serial-access";
import { useCallback, useEffect, useRef, useState } from "react";

import { serialsMatch } from "@repo/api/domains/iot/iot.schema";
import { FLASH_FAMILY_SPECS } from "@repo/iot";
import type { FlashFamily } from "@repo/iot";
import { EsptoolBootloader } from "@repo/iot/flash/web/esptool-bootloader";
import type { SerialPort } from "@repo/iot/transport/web";

import { BenchIdentification } from "./bench-identification";
import type { IdentificationRefusal } from "./bench-identification";

export interface IdentifiedUnit {
  port: ResetPort;
}

/** Why a chosen port gave no unit; a port a flash still runs on is left alone. */
export type NoUnit =
  | { kind: "refused"; refusal: IdentificationRefusal }
  | { kind: "portFlashing" }
  | { kind: "portNotOpened"; reason: PortFailure }
  /** The unit named another family, so it was not read any further. */
  | { kind: "otherFamily"; named: NamedFamily; port: SerialPort };

/** What a port chosen while the identified unit is kept came to. */
export type NextUnit = { kind: "identifying" } | { kind: "other"; unit: IdentifiedUnit } | NoUnit;

export type BenchIdentificationState =
  | { kind: "idle" }
  | { kind: "identifying" }
  | ({ kind: "identified"; next?: NextUnit } & IdentifiedUnit)
  | NoUnit;

/**
 * Chooses a bench port and identifies the unit on it in its bootloader. The port stays with the
 * caller, so whatever follows runs on it without the chooser opening again. The unit is reset
 * out afterwards, so the port goes with the ports granted before that reset. The chip does not tell
 * a MiniPAR from an Ambit, so the unit is asked its family first. `handedPort` holds a unit that
 * named this family already, and is read without the chooser.
 */
export function useBenchIdentification(family: FlashFamily, handedPort?: SerialPort) {
  const [state, setState] = useState<BenchIdentificationState>({
    kind: handedPort === undefined ? "idle" : "identifying",
  });
  const readHandedRef = useRef<SerialPort | null>(null);
  const [isChoosingPort, setIsChoosingPort] = useState(false);

  /** Undefined when the chooser was closed, which leaves whatever was there before. */
  const choosePort = useCallback(async (): Promise<SerialPort | undefined> => {
    setIsChoosingPort(true);
    const port = await navigator.serial?.requestPort().catch(() => undefined);
    setIsChoosingPort(false);
    return port;
  }, []);

  const readChip = useCallback(
    async (port: SerialPort): Promise<({ kind: "identified" } & IdentifiedUnit) | NoUnit> => {
      if (BenchFlashSession.isRunningOn(port)) {
        return { kind: "portFlashing" };
      }

      const grantedBefore = await WebSerialAccess.grantedPorts();
      const spec = FLASH_FAMILY_SPECS[family];
      const identity = await new BenchIdentification(new EsptoolBootloader(port, spec), spec).run();

      return identity.outcome === "identified"
        ? { kind: "identified", port: { port, mac: identity.mac, grantedBefore } }
        : { kind: "refused", refusal: identity.refusal };
    },
    [family],
  );

  const readUnit = useCallback(
    async (port: SerialPort): Promise<({ kind: "identified" } & IdentifiedUnit) | NoUnit> => {
      if (BenchFlashSession.isRunningOn(port)) {
        return { kind: "portFlashing" };
      }

      const hello = await WebSerialAccess.askFamily(port);
      if (hello.kind === "notOpened") {
        return { kind: "portNotOpened", reason: hello.reason };
      }

      const { family: named } = hello;
      return named === undefined || named === family
        ? readChip(port)
        : { kind: "otherFamily", named, port };
    },
    [family, readChip],
  );

  // A development remount runs the effect twice, and a port is opened by one reader at a time.
  useEffect(() => {
    if (handedPort === undefined || readHandedRef.current === handedPort) {
      return;
    }

    readHandedRef.current = handedPort;
    void readChip(handedPort).then(setState);
  }, [handedPort, readChip]);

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

      const showNext = (next: NextUnit) => setState({ kind: "identified", port: kept.port, next });

      showNext({ kind: "identifying" });
      const read = await readUnit(port);
      if (read.kind !== "identified") {
        showNext(read);
        return;
      }

      const isSameUnit = serialsMatch(read.port.mac, kept.port.mac, family);
      if (isSameUnit) {
        setState(read);
      } else {
        showNext({ kind: "other", unit: read });
      }
    },
    [choosePort, family, readUnit],
  );

  const goOn = useCallback(({ port }: IdentifiedUnit) => {
    setState({ kind: "identified", port });
  }, []);

  return { state, isChoosingPort, identify, identifyKeeping, goOn };
}
