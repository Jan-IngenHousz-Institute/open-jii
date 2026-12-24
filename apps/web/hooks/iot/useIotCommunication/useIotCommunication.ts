"use client";

import { PortFlashingError, RunningFlashes } from "@/hooks/iot/useBenchFlash/running-flashes";
import { useCallback, useEffect, useRef, useState } from "react";
import { getSensorFamilyLabel } from "~/util/sensor-family";

import type { SensorFamily } from "@repo/api/domains/protocol/protocol.schema";
import { useTranslation } from "@repo/i18n";
import type {
  IDeviceDriver,
  IReopenableTransportAdapter,
  ITransportAdapter,
  SerialPortSettings,
} from "@repo/iot";
import {
  identifyDevice,
  AmbitDriver,
  GenericDeviceDriver,
  GENERIC_BLE_UUIDS,
  GENERIC_SERIAL_DEFAULTS,
  MiniParDriver,
  MultispeqDriver,
  MULTISPEQ_SERIAL_DEFAULTS,
  isTransportSupported,
} from "@repo/iot";
import type { DeviceIdentity } from "@repo/iot";
import { ChooserClosedError, WebBluetoothAdapter, WebSerialAdapter } from "@repo/iot/transport/web";
import type { SerialPort } from "@repo/iot/transport/web";

import { sensorFamilyToDeviceType } from "../device-type-mapping";

export type ConnectionType = "bluetooth" | "serial";

interface DeviceInfo {
  device_name?: string;
  device_battery?: number;
  device_version?: string;
  device_id?: string;
}

/** Opens the port given, or the one picked in the browser's list, unless a flash runs on it. */
async function openIdlePort(
  settings: SerialPortSettings,
  port?: SerialPort,
): Promise<IReopenableTransportAdapter> {
  const chosen = port ?? (await WebSerialAdapter.requestPort());
  if (RunningFlashes.isOn(chosen)) {
    throw new PortFlashingError();
  }

  return WebSerialAdapter.connect(chosen, settings);
}

/** `port` opens a serial port already granted, with no chooser. */
export async function createAdapter(
  sensorFamily: SensorFamily,
  connectionType: ConnectionType,
  port?: SerialPort,
): Promise<ITransportAdapter> {
  const deviceType = sensorFamilyToDeviceType(sensorFamily);

  // Check transport support at the driver level
  if (!isTransportSupported(deviceType, connectionType)) {
    throw new Error(
      `${getSensorFamilyLabel(sensorFamily)} does not support ${connectionType} transport. ` +
        (connectionType === "bluetooth"
          ? "This device uses Bluetooth Classic which is not available via Web Bluetooth (BLE-only). Use a serial connection instead."
          : "Use a Bluetooth connection instead."),
    );
  }

  if (connectionType === "bluetooth") {
    return WebBluetoothAdapter.requestAndConnect({
      serviceUUID: GENERIC_BLE_UUIDS.SERVICE,
      writeUUID: GENERIC_BLE_UUIDS.WRITE,
      notifyUUID: GENERIC_BLE_UUIDS.NOTIFY,
    });
  }

  // Serial - use device-specific defaults
  const serialDefaults =
    sensorFamily === "multispeq" ? MULTISPEQ_SERIAL_DEFAULTS : GENERIC_SERIAL_DEFAULTS;
  return openIdlePort(serialDefaults, port);
}

/** A port opened with no family in mind: bench instruments are not registered devices. */
export function openSerialPort(): Promise<IReopenableTransportAdapter> {
  return openIdlePort(GENERIC_SERIAL_DEFAULTS);
}

export function createDriver(sensorFamily: SensorFamily): IDeviceDriver {
  switch (sensorFamily) {
    case "multispeq":
      return new MultispeqDriver();
    case "ambit":
      return new AmbitDriver();
    case "minipar":
      return new MiniParDriver();
    default:
      return new GenericDeviceDriver();
  }
}

// ── Hook ─────────────────────────────────────────────────────────────────────

export function useIotCommunication(
  sensorFamily: SensorFamily,
  connectionType: ConnectionType = "bluetooth",
) {
  const { t } = useTranslation("iot");
  const [isConnected, setIsConnected] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [identity, setIdentity] = useState<DeviceIdentity>();
  const [deviceInfo, setDeviceInfo] = useState<DeviceInfo | null>(null);
  const [driver, setDriver] = useState<IDeviceDriver | null>(null);
  const driverRef = useRef<IDeviceDriver | null>(null);
  const adapterRef = useRef<ITransportAdapter | null>(null);

  const generation = useRef(0);

  // Disconnect on unmount
  useEffect(() => {
    const connection = generation;
    return () => {
      connection.current++;
      driverRef.current
        ?.destroy()
        .catch((err: unknown) => console.error("Cleanup disconnect error:", err));
    };
  }, []);

  const connect = useCallback(async () => {
    if (driverRef.current) return;
    const session = ++generation.current;
    setIdentity(undefined);
    setDeviceInfo(null);
    setIsConnected(false);
    setDriver(null);
    setIsConnecting(true);
    setError(null);

    let adapter: ITransportAdapter | undefined;

    try {
      adapter = await createAdapter(sensorFamily, connectionType);

      if (session !== generation.current) {
        await adapter.disconnect();
        return;
      }
      const { connector: newDriver, info } = await identifyDevice(adapter);
      if (session !== generation.current) {
        await newDriver.destroy();
        return;
      }
      driverRef.current = newDriver;
      adapterRef.current = adapter;
      setIdentity(info);
      setDeviceInfo({
        device_name: info.name,
        device_id: info.deviceId,
        device_battery: info.batteryPercent,
        device_version: info.firmwareVersion,
      });

      // Listen for device disconnect events from the transport
      adapter.onStatusChanged((connected, err) => {
        if (!connected && generation.current === session && adapterRef.current === adapter) {
          console.debug("[IoT] Device disconnected", err);
          setIsConnected(false);
          setDriver(null);
          setDeviceInfo(null);
          setIdentity(undefined);
          setError(err ? err.message : "Device disconnected");
          driverRef.current = null;
          adapterRef.current = null;
          // A port reported lost can still be open, and could not be chosen again.
          newDriver.destroy().catch((cause: unknown) => console.error("Disconnect error:", cause));
        }
      });

      setDriver(newDriver);
      setIsConnected(true);
    } catch (err) {
      // Release the port/adapter so the user can retry
      // eslint-disable-next-line @typescript-eslint/no-empty-function
      await adapter?.disconnect().catch(() => {});
      if (session !== generation.current) return;
      setDriver(null);
      setDeviceInfo(null);
      setIdentity(undefined);
      if (err instanceof ChooserClosedError) return;
      if (err instanceof PortFlashingError) {
        setError(t("iot.devices.firmware.flash.portFlashing"));
        return;
      }
      setError(err instanceof Error ? err.message : "Failed to connect to device");
      console.error("Connection error:", err);
    } finally {
      if (session === generation.current) setIsConnecting(false);
    }
  }, [sensorFamily, connectionType, t]);

  const disconnect = useCallback(async () => {
    generation.current++;
    const current = driverRef.current;
    driverRef.current = null;
    adapterRef.current = null;
    setIsConnecting(false);
    setDriver(null);
    setDeviceInfo(null);
    setIdentity(undefined);
    setIsConnected(false);
    setError(null);
    try {
      await current?.destroy();
    } catch (err) {
      console.error("Disconnect error:", err);
    }
  }, []);

  return {
    isConnected,
    isConnecting,
    error,
    identity,
    deviceInfo,
    driver,
    connect,
    disconnect,
  };
}
