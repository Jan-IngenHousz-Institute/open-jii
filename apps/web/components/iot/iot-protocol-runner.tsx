"use client";

import { Hand, Loader2, Play, Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  offersRegister,
  registerPrefill,
} from "~/components/iot-devices/calibration/wizard/unit-on-port";
import { RegisterIotDeviceDialog } from "~/components/iot-devices/register-iot-device-dialog";
import { UnitLookupFailed } from "~/components/iot-devices/unit-lookup-failed";
import { UnitMayBeRegistered } from "~/components/iot-devices/unit-may-be-registered";
import { sensorFamilyToDeviceType } from "~/hooks/iot/device-type-mapping";
import { useAutoConnectionType } from "~/hooks/iot/useAutoConnectionType";
import { useIotBrowserSupport } from "~/hooks/iot/useIotBrowserSupport";
import { useIotCommunication } from "~/hooks/iot/useIotCommunication/useIotCommunication";
import { useIotProtocolExecution } from "~/hooks/iot/useIotProtocolExecution/useIotProtocolExecution";
import { useUnitOnPort } from "~/hooks/iot/useUnitOnPort/useUnitOnPort";

import type { SensorFamily } from "@repo/api/domains/protocol/protocol.schema";
import { useTranslation } from "@repo/i18n";
import { DEVICE_TRANSPORT_SUPPORT, protocolRequiresInteraction } from "@repo/iot";
import { runnable, matchesProfile } from "@repo/multispeq-protocol/schedule";
import { Button } from "@repo/ui/components/button";
import { cn } from "@repo/ui/lib/utils";

import { ConnectionModule } from "./connection-module";
import { ProtocolResultsDisplay } from "./iot-protocol-results-display";

interface IotProtocolRunnerProps {
  protocolCode: unknown;
  sensorFamily: SensorFamily;
  layout?: "horizontal" | "vertical";
}

interface TestResult {
  success: boolean;
  data?: unknown;
  error?: string;
  executionTime: number;
  timestamp: Date;
}

export function IotProtocolRunner({
  protocolCode,
  sensorFamily,
  layout = "horizontal",
}: IotProtocolRunnerProps) {
  const { t } = useTranslation("iot");
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const isRunningRef = useRef(false);
  const [connectionType, setConnectionType] = useState<"bluetooth" | "serial">("bluetooth");
  const browserSupport = useIotBrowserSupport(sensorFamily);
  const runnableProtocolCode = useMemo(
    () => (runnable(protocolCode, sensorFamily) ? protocolCode : undefined),
    [protocolCode, sensorFamily],
  );
  const [tested, setTested] = useState<string>();

  // A Bluetooth Classic-only device is BLE-incapable, so Web Bluetooth cannot
  // reach it and the user must be directed to USB/serial. This is derived from
  // the IoT transport capability flags, not a hard-coded family.
  const transportCaps = DEVICE_TRANSPORT_SUPPORT[sensorFamilyToDeviceType(sensorFamily)];
  const bluetoothClassicOnly = transportCaps.supportsBluetoothClassic && !transportCaps.supportsBLE;
  const [registerOpen, setRegisterOpen] = useState(false);

  // Protocols with a physical open/close clamp gate (par_led_start_on_*) pause
  // with the device silent until the user acts; warn so they know to follow the
  // device's prompts rather than assuming it hung. See OJD-1643.
  const requiresInteraction = protocolRequiresInteraction(runnableProtocolCode);

  useAutoConnectionType(browserSupport, setConnectionType);

  const { isConnected, isConnecting, error, deviceInfo, identity, driver, connect, disconnect } =
    useIotCommunication(sensorFamily, connectionType);

  const mismatch = identity && (identity.family !== sensorFamily || identity.commandsOnly);
  // The register stitch: hardware just tested here enters the registry without retyping its
  // serial, matched by family and serial as the calibration bench matches it. A MultispeQ whose
  // four bytes fit one the operator can see, or a unit whose lookup failed, is not offered it.
  const reportedSerial = isConnected && deviceInfo ? (deviceInfo.device_id ?? "") : undefined;
  const { unit: onPort, retry: retryUnitLookup } = useUnitOnPort(reportedSerial, sensorFamily, {
    enabled: !mismatch,
  });
  const isUnitMatched = sensorFamily !== "mobile" && !mismatch;
  const isRegisterOffered = isUnitMatched && offersRegister(onPort);
  const possibleDevices = onPort.kind === "unregistered" ? onPort.uncomparable : [];
  const isUnitLookupFailed = isUnitMatched && onPort.kind === "failed";
  // A unit that reports no serial cannot be looked up, so the link may sit under a registered one.
  const registerLabel =
    onPort.kind === "unnamed"
      ? t("iot.protocolRunner.registerUnnamed")
      : t("iot.protocolRunner.registerDevice");
  const prefill = registerPrefill(onPort);

  function openRegister() {
    setRegisterOpen(true);
  }

  function renderRegisterStitch() {
    if (isUnitLookupFailed) {
      return <UnitLookupFailed onRetry={retryUnitLookup} />;
    }
    if (!isRegisterOffered) {
      return undefined;
    }
    return (
      <div className="space-y-2">
        {possibleDevices.length > 0 && (
          <UnitMayBeRegistered serial={prefill.serialNumber} devices={possibleDevices} />
        )}
        <Button type="button" variant="link" size="sm" className="w-full" onClick={openRegister}>
          <Plus className="size-4" aria-hidden />
          {registerLabel}
        </Button>
      </div>
    );
  }

  // The new device needs nothing from this page; the unit's lookup finds it and the stitch goes.
  function keepTesting() {
    setRegisterOpen(false);
  }

  const { executeProtocol } = useIotProtocolExecution(driver, isConnected, sensorFamily);

  // Disconnect when sensor family changes
  useEffect(() => {
    if (isConnected || isConnecting) {
      void disconnect();
      setTestResult(null);
      setTested(undefined);
    }
    // Only trigger on sensorFamily change, not on every render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sensorFamily]);

  const handleRunProtocol = async () => {
    if (!isConnected || isRunningRef.current || mismatch || !runnableProtocolCode) return;

    isRunningRef.current = true;
    setIsRunning(true);
    setTestResult(null);
    setTested(JSON.stringify(runnableProtocolCode));
    const startTime = Date.now();

    try {
      const result = await executeProtocol(runnableProtocolCode);
      const executionTime = Date.now() - startTime;

      setTestResult({
        success: true,
        data: result,
        executionTime,
        timestamp: new Date(),
      });
    } catch (err) {
      const executionTime = Date.now() - startTime;
      setTestResult({
        success: false,
        error: err instanceof Error ? err.message : "Protocol execution failed",
        executionTime,
        timestamp: new Date(),
      });
    } finally {
      isRunningRef.current = false;
      setIsRunning(false);
    }
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-4">
      <div
        className={cn(
          "flex min-h-0 min-w-0 flex-1 flex-col gap-4",
          layout === "horizontal" && "md:flex-row md:gap-6",
        )}
      >
        {/* Left Column - Device & Protocol */}
        <div
          className={cn(
            "w-full min-w-0 space-y-4",
            layout === "horizontal" && "md:w-80 md:space-y-6",
          )}
        >
          {!runnableProtocolCode && (
            <p className="text-muted-foreground text-xs">{t("iot.preview.paused")}</p>
          )}
          {mismatch ? (
            <p>
              {identity.commandsOnly ? t("iot.preview.commandsOnly") : t("iot.preview.mismatch")}
            </p>
          ) : (
            isConnected &&
            sensorFamily === "multispeq" && (
              <p>
                {matchesProfile(identity ?? undefined)
                  ? "MultispeQ v2 · 3.211"
                  : t("iot.preview.unverified")}
              </p>
            )
          )}
          <ConnectionModule
            connectionType={connectionType}
            onConnectionTypeChange={setConnectionType}
            browserSupport={browserSupport}
            bluetoothClassicOnly={bluetoothClassicOnly}
            isConnected={isConnected}
            isConnecting={isConnecting}
            error={error}
            deviceInfo={deviceInfo}
            sensorFamily={sensorFamily}
            onConnect={connect}
            onDisconnect={disconnect}
            registerAction={renderRegisterStitch()}
            action={
              <Button
                type="button"
                onClick={handleRunProtocol}
                disabled={isRunning || !!mismatch || !runnableProtocolCode}
                size="sm"
                className="w-full"
              >
                {isRunning ? (
                  <>
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 shrink-0 animate-spin" />
                    <span className="truncate">{t("iot.protocolRunner.running")}</span>
                  </>
                ) : (
                  <>
                    <Play className="mr-1.5 h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{t("iot.protocolRunner.runProtocol")}</span>
                  </>
                )}
              </Button>
            }
          />

          {/* Interactive protocols pause for the user to open/close the clamp.
              The device gives no signal while it waits, so prompt the user to
              follow the device rather than assume the run stalled. */}
          {isConnected && requiresInteraction && (
            <div className="bg-muted text-foreground flex items-start gap-2 rounded-lg p-3">
              <Hand className="text-primary mt-0.5 h-4 w-4 shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-medium">{t("iot.protocolRunner.interactionTitle")}</p>
                <p className="text-muted-foreground mt-0.5 text-sm">
                  {t("iot.protocolRunner.interactionHint")}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Right Column - Results */}
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          {testResult && tested !== JSON.stringify(protocolCode) && (
            <p>{t("iot.preview.previous")}</p>
          )}
          <ProtocolResultsDisplay testResult={testResult} />
        </div>
      </div>

      {/* Keyed by serial: the form captures its defaults at mount, so a device
          connecting after first render must remount the dialog to be prefilled. */}
      <RegisterIotDeviceDialog
        key={`${prefill.serialNumber}|${prefill.reportedAddressPart ?? ""}`}
        open={registerOpen}
        onOpenChange={setRegisterOpen}
        defaultSerialNumber={prefill.serialNumber}
        defaultDeviceType={sensorFamily === "mobile" ? undefined : sensorFamily}
        reportedAddressPart={prefill.reportedAddressPart}
        onRegistered={keepTesting}
      />
    </div>
  );
}
