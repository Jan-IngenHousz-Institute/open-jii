"use client";

import { BenchFlashSession } from "@/hooks/iot/useBenchFlash/bench-flash-session";
import { useCallback, useEffect, useRef, useState } from "react";
import { MockTransportAdapter, parseMockFamilies } from "~/lib/iot/mock-devices";
import type { MockDeviceFamily } from "~/lib/iot/mock-devices";

import type {
  DeviceIdentity,
  IDeviceDriver,
  IdentifiedDevice,
  ITransportAdapter,
  SensorFamily,
} from "@repo/iot";
import {
  AMBYTE_FRAMING,
  AmbyteDriver,
  AmbyteRefusal,
  GENERIC_BLE_UUIDS,
  GENERIC_SERIAL_DEFAULTS,
  GenericCommandConnector,
  identifyDevice,
  readSerialOverInfo,
} from "@repo/iot";
import {
  SerialPortInUseError,
  WebBluetoothAdapter,
  WebSerialAdapter,
} from "@repo/iot/transport/web";
import type { BluetoothDevice, SerialPort } from "@repo/iot/transport/web";

export type BenchLink = "usb" | "bluetooth";

export type BenchConnectKind = "serial" | "bluetooth" | "mock";

/** Where a unit is reached, kept so it can be opened again without the browser's list. */
export type BenchSource =
  | { kind: "serial"; port: SerialPort }
  | { kind: "bluetooth"; device: BluetoothDevice }
  | { kind: "mock"; index: number; family: MockDeviceFamily };

export type BenchUnitState =
  | { kind: "identifying" }
  // Silent to every probe in a group with Ambytes, so asked again as an Ambyte still starting.
  | { kind: "starting"; seconds: number }
  | { kind: "failed"; reason: BenchFailure }
  | {
      kind: "connected";
      family: SensorFamily;
      identity: DeviceIdentity;
      /**
       * The serial the unit reported: from its hello, from INFO for a family that answers it, or
       * an Ambyte's MAC from `identity`.
       */
      serial: string | undefined;
      driver: IDeviceDriver;
      /** Why the unit reported no serial, when it said so or never answered as an Ambyte. */
      refusal?: BenchRefusal;
    }
  | { kind: "closed" };

export type BenchFailure = "portInUse" | "portFlashing" | "openFailed";

export type BenchRefusal =
  | { code: "noPrompt"; seconds: number }
  // An image without `identity`; what the console printed is kept as the unit printed it.
  | { code: "identityUnsupported"; unitMessage: string }
  | { code: "identityFailed"; unitMessage: string }
  | { code: "identityUnreadable" };

/** What a unit said about itself once identified. */
type BenchReading = Omit<Extract<BenchUnitState, { kind: "connected" }>, "kind">;

export interface BenchUnit {
  id: string;
  link: BenchLink;
  source: BenchSource;
  state: BenchUnitState;
}

/** Which allowed ports Reconnect keeps open: a family the group holds, with a member's serial. */
export type BenchMembership = (family: SensorFamily, serial: string | undefined) => boolean;

export interface BenchReconnectOptions {
  /** Only a MultispeQ pairs over Bluetooth Classic, so a group without one skips paired ports. */
  opensBluetooth: boolean;
}

export interface BenchGroupOptions {
  /** A group with Ambyte members waits for a silent USB port to start as an Ambyte. */
  waitsForAmbyte: boolean;
}

const BLE_CONFIG = {
  serviceUUID: GENERIC_BLE_UUIDS.SERVICE,
  writeUUID: GENERIC_BLE_UUIDS.WRITE,
  notifyUUID: GENERIC_BLE_UUIDS.NOTIFY,
};

const PROBE_TIMEOUT_MS = 2000;

/** How long the driver waits for an Ambyte's prompt when it connects as one. */
const AMBYTE_START_SECONDS = AMBYTE_FRAMING.CONSOLE_READY_TIMEOUT / 1000;

/** A paired Bluetooth Classic device in the serial list is the one kind of port with a service class. */
function linkOf(source: BenchSource): BenchLink {
  if (source.kind === "bluetooth") {
    return "bluetooth";
  }
  if (source.kind === "serial" && source.port.getInfo().bluetoothServiceClassId !== undefined) {
    return "bluetooth";
  }
  return "usb";
}

function isPortFlashing(state: BenchUnitState): boolean {
  return state.kind === "failed" && state.reason === "portFlashing";
}

function isListDismissed(error: unknown): boolean {
  return error instanceof DOMException && error.name === "NotFoundError";
}

function openAdapter(source: BenchSource): Promise<ITransportAdapter> {
  switch (source.kind) {
    case "serial":
      return WebSerialAdapter.connect(source.port, GENERIC_SERIAL_DEFAULTS);
    case "bluetooth":
      return WebBluetoothAdapter.connect(source.device, BLE_CONFIG);
    case "mock":
      return Promise.resolve(new MockTransportAdapter(source.index, source.family));
  }
}

/** The raw fallback for a port that answered no probe, unlike a device that named itself. */
function isUnidentified({ connector, info }: IdentifiedDevice): boolean {
  return connector instanceof GenericCommandConnector && info.name === undefined;
}

function identityRefusal(error: unknown): BenchRefusal {
  if (!(error instanceof AmbyteRefusal)) {
    return { code: "identityUnreadable" };
  }

  const unitMessage = error.unitMessage ?? "";
  return error.reason === "unsupported"
    ? { code: "identityUnsupported", unitMessage }
    : { code: "identityFailed", unitMessage };
}

/** An Ambyte's MAC, from `identity`. Asked again when the handshake brought none, to learn why. */
async function readAmbyte(driver: AmbyteDriver, info: DeviceIdentity): Promise<BenchReading> {
  const reading: BenchReading = { family: "ambyte", identity: info, serial: info.deviceId, driver };
  if (info.deviceId !== undefined) {
    return reading;
  }

  // The driver's initialize waits for the prompt but carries on without one; a last nudge tells
  // a console that came up from one that never did.
  try {
    await driver.waitForConsole(PROBE_TIMEOUT_MS);
  } catch {
    return { ...reading, refusal: { code: "noPrompt", seconds: AMBYTE_START_SECONDS } };
  }

  try {
    const identity = await driver.getDeviceIdentity();
    return { ...reading, identity, serial: identity.deviceId };
  } catch (error) {
    console.error("Bench Ambyte did not report its identity:", error);
    return { ...reading, refusal: identityRefusal(error) };
  }
}

async function readIdentified({
  family,
  info,
  connector,
}: IdentifiedDevice): Promise<BenchReading> {
  if (connector instanceof AmbyteDriver) {
    return readAmbyte(connector, info);
  }

  const serial =
    info.deviceId ?? (await readSerialOverInfo(connector, family).catch(() => undefined));
  return { family, identity: info, serial, driver: connector };
}

/**
 * Asks a silent port again as an Ambyte, which may restart when its port opens and show its
 * prompt only 20 to 35 s later. The port stays open throughout, since reopening may restart it
 * again. One that never shows its prompt goes back to the raw connector it had, saying why.
 */
async function readAsAmbyte(
  adapter: ITransportAdapter,
  silent: IdentifiedDevice,
): Promise<BenchReading> {
  const reading = await readIdentified(await identifyDevice(adapter, { assumeFamily: "ambyte" }));
  const isUnplugged = !adapter.isConnected();
  const hasNoPrompt = reading.refusal?.code === "noPrompt";
  if (isUnplugged || !hasNoPrompt) {
    return reading;
  }

  await silent.connector.initialize(adapter);
  return { ...(await readIdentified(silent)), refusal: reading.refusal };
}

/**
 * The units on this computer for a group's bench: one connection per port, each identified on
 * its own so a slow unit holds up only itself. Each unit keeps its port, so a closed unit can be
 * opened again without the browser's list. Every connection closes when the hook unmounts.
 */
export function useIotGroupConnections({ waitsForAmbyte }: BenchGroupOptions) {
  const [units, setUnits] = useState<BenchUnit[]>([]);
  const [isPicking, setIsPicking] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);
  const unitsRef = useRef(units);
  unitsRef.current = units;
  // The group's members load after the hook mounts.
  const waitsForAmbyteRef = useRef(waitsForAmbyte);
  waitsForAmbyteRef.current = waitsForAmbyte;
  // A close reports false through the same callback an unplug does, so only the unit's current
  // connection may drop its row.
  const connectionsRef = useRef(new Map<string, ITransportAdapter>());
  // Ports still identifying, which an Ambyte's start can keep open for most of a minute.
  const openingRef = useRef(new Map<string, ITransportAdapter>());
  const isUnmountedRef = useRef(false);
  const mockCounterRef = useRef(0);

  const updateUnit = useCallback((id: string, state: BenchUnitState) => {
    setUnits((previous) => previous.map((unit) => (unit.id === id ? { ...unit, state } : unit)));
  }, []);

  const dropUnit = useCallback((id: string) => {
    setUnits((previous) => previous.filter((unit) => unit.id !== id));
  }, []);

  useEffect(() => {
    isUnmountedRef.current = false;
    const connections = connectionsRef.current;
    const opening = openingRef.current;

    return () => {
      isUnmountedRef.current = true;
      connections.clear();
      for (const adapter of opening.values()) {
        adapter
          .disconnect()
          .catch((error: unknown) => console.error("Cleanup disconnect error:", error));
      }
      for (const unit of unitsRef.current) {
        if (unit.state.kind !== "connected") continue;
        unit.state.driver
          .destroy()
          .catch((error: unknown) => console.error("Cleanup disconnect error:", error));
      }
    };
  }, []);

  const openUnit = useCallback(
    async (unit: BenchUnit): Promise<BenchUnitState> => {
      const { source } = unit;
      if (source.kind === "serial" && BenchFlashSession.isRunningOn(source.port)) {
        const state: BenchUnitState = { kind: "failed", reason: "portFlashing" };
        updateUnit(unit.id, state);
        return state;
      }

      let adapter: ITransportAdapter | undefined;

      try {
        adapter = await openAdapter(source);
        openingRef.current.set(unit.id, adapter);
        const identified = await identifyDevice(adapter, {
          probeTimeoutMs: PROBE_TIMEOUT_MS,
          recogniseAmbyte: true,
        });
        // An Ambyte is reached over USB only.
        const mayBeStartingAmbyte =
          waitsForAmbyteRef.current && unit.link === "usb" && isUnidentified(identified);

        if (mayBeStartingAmbyte) {
          updateUnit(unit.id, { kind: "starting", seconds: AMBYTE_START_SECONDS });
        }
        const reading = mayBeStartingAmbyte
          ? await readAsAmbyte(adapter, identified)
          : await readIdentified(identified);

        if (isUnmountedRef.current) {
          await reading.driver.destroy();
          return { kind: "closed" };
        }

        // An unplug ends the driver's wait as silence would; it returns the row as any unplug does.
        const isUnpluggedWhileStarting = mayBeStartingAmbyte && !adapter.isConnected();
        if (isUnpluggedWhileStarting) {
          await adapter.disconnect().catch(() => undefined);
          dropUnit(unit.id);
          return { kind: "closed" };
        }

        // An unplug or a switched-off unit returns only its own row.
        connectionsRef.current.set(unit.id, adapter);
        adapter.onStatusChanged((connected) => {
          const isLost = !connected && connectionsRef.current.get(unit.id) === adapter;
          if (!isLost) return;

          connectionsRef.current.delete(unit.id);
          dropUnit(unit.id);
          // The page still holds the port, which could not be chosen again until it is closed.
          reading.driver.destroy().catch(() => undefined);
        });

        const state: BenchUnitState = { kind: "connected", ...reading };
        updateUnit(unit.id, state);
        return state;
      } catch (error) {
        // Leaving the page closes the ports still identifying, which is no failure.
        if (isUnmountedRef.current) {
          return { kind: "closed" };
        }

        console.error("Bench unit failed to open:", error);
        await adapter?.disconnect().catch(() => undefined);
        const state: BenchUnitState = {
          kind: "failed",
          reason: error instanceof SerialPortInUseError ? "portInUse" : "openFailed",
        };
        updateUnit(unit.id, state);
        return state;
      } finally {
        openingRef.current.delete(unit.id);
      }
    },
    [dropUnit, updateUnit],
  );

  const pickSource = useCallback(async (kind: BenchConnectKind): Promise<BenchSource> => {
    if (kind === "serial") {
      return { kind, port: await WebSerialAdapter.requestPort() };
    }
    if (kind === "bluetooth") {
      return { kind, device: await WebBluetoothAdapter.requestDevice(BLE_CONFIG) };
    }

    const index = mockCounterRef.current + 1;
    mockCounterRef.current = index;
    const families = parseMockFamilies();
    return { kind, index, family: families[(index - 1) % families.length] };
  }, []);

  /**
   * Opens a closed or failed unit's port again, without the browser's list. A unit that came
   * back on another port after a reset is given that port, which it keeps from then on.
   */
  const reopen = useCallback(
    async (id: string, port?: SerialPort) => {
      const unit = unitsRef.current.find((candidate) => candidate.id === id);
      const isReopenable = unit?.state.kind === "closed" || unit?.state.kind === "failed";
      if (!isReopenable) return;

      const source: BenchSource = port === undefined ? unit.source : { kind: "serial", port };
      const reopened: BenchUnit = { ...unit, source, state: { kind: "identifying" } };
      setUnits((previous) =>
        previous.map((candidate) => (candidate.id === id ? reopened : candidate)),
      );
      await openUnit(reopened);
    },
    [openUnit],
  );

  /** One pick in the browser's list connects one unit. */
  const connect = useCallback(
    async (kind: BenchConnectKind) => {
      setIsPicking(true);
      setPickError(null);

      let source: BenchSource;
      try {
        source = await pickSource(kind);
      } catch (error) {
        if (!isListDismissed(error)) {
          setPickError(error instanceof Error ? error.message : String(error));
        }
        return;
      } finally {
        setIsPicking(false);
      }

      // A port picked again keeps its row: an open one is left alone, any other opens again.
      const existing = unitsRef.current.find(
        (unit) =>
          unit.source.kind === "serial" &&
          source.kind === "serial" &&
          unit.source.port === source.port,
      );
      if (existing !== undefined) {
        await reopen(existing.id);
        return;
      }

      const unit: BenchUnit = {
        id: crypto.randomUUID(),
        link: linkOf(source),
        source,
        state: { kind: "identifying" },
      };
      setUnits((previous) => [...previous, unit]);
      await openUnit(unit);
    },
    [openUnit, pickSource, reopen],
  );

  /** Closes a unit's connection and keeps its port, so it can be opened again. */
  const close = useCallback(
    async (id: string) => {
      const unit = unitsRef.current.find((candidate) => candidate.id === id);
      if (unit?.state.kind !== "connected") return;

      connectionsRef.current.delete(id);
      updateUnit(id, { kind: "closed" });
      await unit.state.driver.destroy().catch(() => undefined);
    },
    [updateUnit],
  );

  /** Whether a unit is open and identified now, for a caller that runs between renders. */
  const isConnected = useCallback(
    (id: string) =>
      unitsRef.current.some((unit) => unit.id === id && unit.state.kind === "connected"),
    [],
  );

  /**
   * The serial a connected unit names now, undefined when it is gone or silent. Only an Ambyte is
   * asked again; any other unit keeps the serial it named when it connected.
   */
  const readSerial = useCallback(async (id: string): Promise<string | undefined> => {
    const unit = unitsRef.current.find((candidate) => candidate.id === id);
    if (unit?.state.kind !== "connected") return undefined;

    const { driver, serial } = unit.state;
    if (!(driver instanceof AmbyteDriver)) return serial;

    const identity = await driver.getDeviceIdentity().catch(() => undefined);
    return identity?.deviceId;
  }, []);

  /** Drops a unit's row, closing its connection if it holds one. */
  const remove = useCallback(
    async (id: string) => {
      const unit = unitsRef.current.find((candidate) => candidate.id === id);
      connectionsRef.current.delete(id);
      dropUnit(id);

      if (unit?.state.kind === "connected") {
        await unit.state.driver.destroy().catch(() => undefined);
      }
    },
    [dropUnit],
  );

  /**
   * Opens every port this site was allowed that no unit holds, identifies them in parallel, and
   * closes again each one that `belongs` turns away, along with each that would not open. A port a
   * flash still runs on keeps a row that says so, and a unit that failed is tried again on its
   * own. Resolves to how many of those ports would not open.
   */
  const reconnectKnown = useCallback(
    async (
      belongs: BenchMembership,
      { opensBluetooth }: BenchReconnectOptions,
    ): Promise<number> => {
      const held = new Set(
        unitsRef.current.flatMap((unit) =>
          unit.source.kind === "serial" ? [unit.source.port] : [],
        ),
      );

      // The families share USB ids, so a table of them could hide a member: every USB port opens.
      function mayHoldMember(port: SerialPort) {
        return opensBluetooth || linkOf({ kind: "serial", port }) === "usb";
      }

      const ports = (await WebSerialAdapter.knownPorts()).filter(
        (port) => !held.has(port) && mayHoldMember(port),
      );
      const added = ports.map(
        (port): BenchUnit => ({
          id: crypto.randomUUID(),
          link: linkOf({ kind: "serial", port }),
          source: { kind: "serial", port },
          state: { kind: "identifying" },
        }),
      );
      const failed = unitsRef.current.filter((unit) => unit.state.kind === "failed");
      setUnits((previous) => [...previous, ...added]);

      const retrying = Promise.all(failed.map((unit) => reopen(unit.id)));
      const states = await Promise.all(
        added.map(async (unit) => {
          const state = await openUnit(unit);
          const isMember = state.kind === "connected" && belongs(state.family, state.serial);
          if (isMember || isPortFlashing(state)) return state;

          if (state.kind === "connected") {
            connectionsRef.current.delete(unit.id);
            await state.driver.destroy().catch(() => undefined);
          }
          dropUnit(unit.id);
          return state;
        }),
      );
      await retrying;

      return states.filter((state) => state.kind === "failed" && !isPortFlashing(state)).length;
    },
    [dropUnit, openUnit, reopen],
  );

  return {
    units,
    isPicking,
    pickError,
    connect,
    close,
    reopen,
    remove,
    reconnectKnown,
    isConnected,
    readSerial,
  };
}
