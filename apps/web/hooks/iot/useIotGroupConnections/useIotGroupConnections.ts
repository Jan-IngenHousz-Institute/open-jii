"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MockTransportAdapter, parseMockFamilies } from "~/lib/iot/mock-devices";
import type { MockDeviceFamily } from "~/lib/iot/mock-devices";

import type { DeviceIdentity, IDeviceDriver, ITransportAdapter, SensorFamily } from "@repo/iot";
import {
  GENERIC_BLE_UUIDS,
  GENERIC_SERIAL_DEFAULTS,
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
  | { kind: "failed"; reason: BenchFailure }
  | {
      kind: "connected";
      family: SensorFamily;
      identity: DeviceIdentity;
      /** The serial the unit reported, from its hello or, for a family that answers it, INFO. */
      serial: string | undefined;
      driver: IDeviceDriver;
    }
  | { kind: "closed" };

export type BenchFailure = "portInUse" | "openFailed";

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

const BLE_CONFIG = {
  serviceUUID: GENERIC_BLE_UUIDS.SERVICE,
  writeUUID: GENERIC_BLE_UUIDS.WRITE,
  notifyUUID: GENERIC_BLE_UUIDS.NOTIFY,
};

const PROBE_TIMEOUT_MS = 2000;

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

/**
 * The units on this computer for a group's bench: one connection per port, each identified on
 * its own so a slow unit holds up only itself. Each unit keeps its port, so a closed unit can be
 * opened again without the browser's list. Every connection closes when the hook unmounts.
 */
export function useIotGroupConnections() {
  const [units, setUnits] = useState<BenchUnit[]>([]);
  const [isPicking, setIsPicking] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);
  const unitsRef = useRef(units);
  unitsRef.current = units;
  // A close reports false through the same callback an unplug does, so only the unit's current
  // connection may drop its row.
  const connectionsRef = useRef(new Map<string, ITransportAdapter>());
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

    return () => {
      isUnmountedRef.current = true;
      connections.clear();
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
      let adapter: ITransportAdapter | undefined;

      try {
        adapter = await openAdapter(unit.source);
        const { family, info, connector } = await identifyDevice(adapter, {
          probeTimeoutMs: PROBE_TIMEOUT_MS,
        });
        const serial =
          info.deviceId ?? (await readSerialOverInfo(connector, family).catch(() => undefined));

        if (isUnmountedRef.current) {
          await connector.destroy();
          return { kind: "closed" };
        }

        // An unplug or a switched-off unit returns only its own row.
        connectionsRef.current.set(unit.id, adapter);
        adapter.onStatusChanged((connected) => {
          if (!connected && connectionsRef.current.get(unit.id) === adapter) dropUnit(unit.id);
        });

        const state: BenchUnitState = {
          kind: "connected",
          family,
          identity: info,
          serial,
          driver: connector,
        };
        updateUnit(unit.id, state);
        return state;
      } catch (error) {
        console.error("Bench unit failed to open:", error);
        await adapter?.disconnect().catch(() => undefined);
        const state: BenchUnitState = {
          kind: "failed",
          reason: error instanceof SerialPortInUseError ? "portInUse" : "openFailed",
        };
        updateUnit(unit.id, state);
        return state;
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
   * closes again each one that `belongs` turns away, along with each that would not open. A unit
   * that failed is tried again on its own row. Resolves to how many of those ports would not open.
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
          if (isMember) return state;

          if (state.kind === "connected") {
            connectionsRef.current.delete(unit.id);
            await state.driver.destroy().catch(() => undefined);
          }
          dropUnit(unit.id);
          return state;
        }),
      );
      await retrying;

      return states.filter((state) => state.kind === "failed").length;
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
  };
}
