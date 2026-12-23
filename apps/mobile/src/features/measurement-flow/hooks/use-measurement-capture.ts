import { useEffect, useMemo, useRef } from "react";
import { toast } from "sonner-native";
import { useConnectedDevices } from "~/features/connection/hooks/use-device-connection";
import { useMultiScanner } from "~/features/connection/hooks/use-multi-scanner";
import type { MultiScanRound, ScanAssignment } from "~/features/connection/hooks/use-multi-scanner";
import type {
  DeviceScanFailure,
  DeviceScanResult,
} from "~/features/connection/services/scan-manager/utils/partition-scan-outcomes";
import { useDeviceSheetStore } from "~/features/connection/stores/use-device-sheet-store";
import { useScannerCommandExecutorStore } from "~/features/connection/stores/use-scanner-command-executor-store";
import { classifyScanError } from "~/features/connection/utils/classify-scan-error";
import { planScan } from "~/features/connection/utils/plan-scan";
import type {
  DevicePlanEntry,
  ScanResult,
} from "~/features/measurement-flow/domain/flow-transitions";
import { useFlowAnswersStore } from "~/features/measurement-flow/stores/use-flow-answers-store";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";
import { playSound } from "~/features/measurement-flow/utils/play-sound";
import { watchFlowStep } from "~/features/measurement-flow/utils/watch-flow-step";
import { useTranslation } from "~/shared/i18n";
import type { FlowNode, MeasurementContent } from "~/shared/measurements/flow-node";
import { createLogger } from "~/shared/observability/logger";
import { trackProductEvent } from "~/shared/observability/product-events";
import type { Device } from "~/shared/types/device";

import { resolveInlineCommand } from "@repo/api/transforms/command-payload";
import { runnable } from "@repo/multispeq-protocol/schedule";

const log = createLogger("measurement-capture");

interface ResolvedTarget {
  family?: unknown;
  command: string | object;
  protocolId?: string;
  protocolName?: string;
}

// Resolves a dispatch target's payload from its hydrated flow node (protocol
// snapshot code or inline command), the same mechanism the current node uses.
// Errors fail only that device's round entry, never the whole round.
function resolveTargetPayload(node: FlowNode | undefined): ResolvedTarget | Error {
  const content = node?.content as MeasurementContent | undefined;
  if (!node || !content) return new Error("Dispatch target is not part of this flow");
  if (content.command) {
    try {
      return { command: resolveInlineCommand(content.command), protocolName: node.name };
    } catch (err) {
      return err instanceof Error ? err : new Error(String(err));
    }
  }
  const code = content.protocol?.code;
  if (!content.protocolId || !runnable(code, content.protocol?.family)) {
    return new Error("Protocol code is unavailable for this dispatch target");
  }
  return {
    command: code,
    family: content.protocol?.family,
    protocolId: content.protocolId,
    protocolName: content.protocol?.name,
  };
}

function commandOf(node: FlowNode | undefined) {
  const target = resolveTargetPayload(node);
  return target instanceof Error ? undefined : target.command;
}

// View-model for MeasurementNode: owns the multi-scan lifecycle so the
// component is a pure render switch over the returned state. nodeId (== cell
// id) attributes the recorded result to its producing cell. See CONTEXT.md.
export function useMeasurementCapture(content: MeasurementContent, nodeId?: string) {
  const { t } = useTranslation("measurementFlow");
  // Resolved once at flow-load (hydrateFlowNodes): snapshot code + cell name.
  const protocol = content.protocol;
  const runnableProtocol = useMemo(
    () =>
      protocol && runnable(protocol.code, protocol.family)
        ? { ...protocol, code: protocol.code }
        : undefined,
    [protocol],
  );
  const {
    executeScanAll,
    executeScanAssignments,
    isScanning,
    deviceStates,
    lastRound,
    reset: resetScan,
    cancelAll,
  } = useMultiScanner();
  const { data: devices = [], refetch: refetchConnectedDevices } = useConnectedDevices();
  const { nextStep, setScanResults, devicePlan, completeDevicePlan, flowNodes } =
    useMeasurementFlowStore();
  // The dispatch plan applies only while THIS node is one of its targets;
  // otherwise it is stale routing state and the node broadcasts as before.
  const activePlan =
    nodeId && devicePlan?.some((p) => p.targetCellId === nodeId) ? devicePlan : undefined;
  // The same payloads a scan would send, so the plan can be read before the start.
  // Undefined stands for a device whose time is not known.
  const plannedTimings = useMemo(
    () =>
      deviceStates.flatMap(({ device, identity }) => {
        const target = activePlan?.find((p) => p.deviceId === device.id);
        if (activePlan && !target) return [];
        const command = target
          ? commandOf(flowNodes.find((n) => n.id === target.targetCellId))
          : runnableProtocol?.code;
        return [planScan(command, identity)];
      }),
    [activePlan, deviceStates, flowNodes, runnableProtocol],
  );
  const openDeviceSheet = useDeviceSheetStore((s) => s.open);
  const scanProgress = useScannerCommandExecutorStore((s) => s.progress);
  const scanStartedAt = useScannerCommandExecutorStore((s) => s.scanStartedAt);

  // Successes accumulated across retry rounds of one Multi-scan: a device
  // that already returned a result is not re-scanned when the user retries
  // the failed ones.
  const successesRef = useRef<DeviceScanResult[]>([]);

  // Per-device payload provenance of the dispatch round (deviceId keyed),
  // stamped onto each result so its upload carries its own protocolId.
  const assignmentMetaRef = useRef<Record<string, { protocolId?: string; protocolName?: string }>>(
    {},
  );

  // Keep stable refs so the disconnect-cleanup effect below doesn't need to
  // list these as dependencies (avoids any memoisation concerns).
  const resetScanRef = useRef(resetScan);
  resetScanRef.current = resetScan;
  const cancelAllRef = useRef(cancelAll);
  cancelAllRef.current = cancelAll;

  // Cover the liveness probe as well as the mutation. A cancelled attempt can
  // finish after the next one has started, including the driver's cancel call.
  const active = useRef({ pending: false });
  const cancelScan = () => {
    const cancelled = { pending: false };
    active.current = cancelled;
    successesRef.current = [];
    assignmentMetaRef.current = {};
    void cancelAllRef.current().finally(() => {
      if (active.current === cancelled) resetScanRef.current();
    });
  };

  useEffect(() => {
    if (devices.length === 0 && isScanning) cancelScan();
  }, [devices.length, isScanning]);

  const completeWithSuccesses = () => {
    // A second tap comes before the page changes. The first one took the results.
    if (successesRef.current.length === 0) return;
    // Order results by connect order so the round reads consistently everywhere.
    const orderOf = (id: string) => {
      const i = devices.findIndex((d) => d.id === id);
      return i === -1 ? Number.MAX_SAFE_INTEGER : i;
    };
    const ordered = [...successesRef.current].sort(
      (a, b) => orderOf(a.device.id) - orderOf(b.device.id),
    );
    successesRef.current = [];
    trackProductEvent("measurement:scan_complete", {
      devices: ordered.length,
      dispatch: Boolean(activePlan),
    });
    setScanResults(
      ordered.map(({ device, result }) => {
        // Read after the scan so an identity handshake that finished while the
        // command was running is included in the persisted per-device result.
        const identity = useScannerCommandExecutorStore
          .getState()
          .executors.get(device.id)?.identity;

        return {
          device: {
            id: device.id,
            name: device.name,
            ...(identity?.family ? { family: identity.family } : {}),
            ...(identity?.firmwareVersion ? { firmwareVersion: identity.firmwareVersion } : {}),
            // Bluetooth ids are the sensor's MAC; USB ids are transient.
            ...(device.type === "bluetooth-classic" ? { address: device.id } : {}),
          },
          result: result as ScanResult,
          ...assignmentMetaRef.current[device.id],
        };
      }),
      nodeId,
    );
    assignmentMetaRef.current = {};
    // The round covered every dispatch target; consumedNodeIds keeps skipping
    // the other targets once while the plan itself is done.
    if (activePlan) completeDevicePlan();
    // Single-node flows wrap nextStep() straight back to this same mounted
    // node; clear the finished round first so it renders Ready again instead
    // of a stale scanning screen with a dead Cancel button.
    resetScan();
    // Play system notification sound when measurement completes. Never block
    // flow advance on audio.
    playSound().catch((e) => log.warn("playSound failed", { err: (e as Error)?.message }));
    nextStep();
  };

  // Build per-device assignments from the plan; a device whose target payload
  // cannot be resolved fails its own entry, the rest of the round still runs.
  const runDispatchRound = (plan: DevicePlanEntry[], pendingDevices: Device[]) => {
    const { flowNodes } = useMeasurementFlowStore.getState();
    const assignments: ScanAssignment[] = [];
    const prefailed: DeviceScanFailure[] = [];
    for (const device of pendingDevices) {
      const target = plan.find((p) => p.deviceId === device.id);
      const node = flowNodes.find((n) => n.id === target?.targetCellId);
      const resolved = resolveTargetPayload(node);
      if (resolved instanceof Error) {
        prefailed.push({ device, error: resolved });
      } else {
        assignments.push({ device, ...resolved });
        assignmentMetaRef.current[device.id] = {
          protocolId: resolved.protocolId,
          protocolName: resolved.protocolName,
        };
      }
    }
    return executeScanAssignments(assignments, prefailed);
  };

  const startScan = async () => {
    if (isScanning || active.current.pending) return;
    const attempt = { pending: true };
    active.current = attempt;
    const isSameStep = watchFlowStep();
    const { iterationCount } = useMeasurementFlowStore.getState();
    const answersNow = () => useFlowAnswersStore.getState().getCycleAnswers(iterationCount);
    const answers = answersNow();
    // A result belongs to the answers it was measured with.
    const isCurrent = () => active.current === attempt && isSameStep() && answersNow() === answers;
    try {
      if (devices.length === 0) {
        trackProductEvent("measurement:scan_block", { reason: "no_device" });
        toast.error(t("measurementFlow:measurementNode.toast.notConnected"));
        return;
      }
      // A dispatch round resolves each device's payload from ITS target cell,
      // so the current node's own protocol guards only apply to broadcast.
      if (!activePlan) {
        if (!content.protocolId) {
          trackProductEvent("measurement:scan_block", { reason: "no_protocol" });
          toast.error(t("measurementFlow:measurementNode.toast.noProtocol"));
          return;
        }
        if (!runnableProtocol) {
          trackProductEvent("measurement:scan_block", { reason: "protocol_unavailable" });
          toast.error(t("measurementFlow:measurementNode.toast.protocolUnavailable"));
          return;
        }
      }

      // The cached device list is polled (~3s) and lags a real drop; probe the
      // live connections first so we fail with a reconnect prompt, not a long hang.
      // A scan that has not started is over once the flow leaves the step, even
      // if it comes back. One that runs is cancelled where the flow leaves.
      let hasLeft = false;
      const unwatch = useMeasurementFlowStore.subscribe(() => {
        hasLeft ||= !isSameStep();
      });
      const { data: liveDevices } = await refetchConnectedDevices().finally(unwatch);
      if (hasLeft || !isCurrent()) return;

      // Only scan devices that haven't succeeded in a previous round; a
      // dispatch round additionally covers only the devices in the plan.
      const pendingDevices = (liveDevices ?? []).filter(
        (d) =>
          !successesRef.current.some((s) => s.device.id === d.id) &&
          (!activePlan || activePlan.some((p) => p.deviceId === d.id)),
      );
      if (pendingDevices.length === 0 && successesRef.current.length === 0) {
        log.warn("scan blocked: no device connected");
        trackProductEvent("measurement:scan_block", { reason: "device_disconnected" });
        toast.error(t("measurementFlow:measurementNode.toast.deviceDisconnected"));
        return;
      }
      if (pendingDevices.length === 0) {
        completeWithSuccesses();
        return;
      }

      try {
        let round: MultiScanRound;
        if (activePlan) {
          round = await runDispatchRound(activePlan, pendingDevices);
        } else if (runnableProtocol) {
          round = await executeScanAll(runnableProtocol, pendingDevices);
        } else {
          return; // unreachable: guarded above
        }
        if (!isCurrent()) return;
        successesRef.current = [
          ...successesRef.current.filter(
            (s) => !round.successes.some((r) => r.device.id === s.device.id),
          ),
          ...round.successes,
        ];

        if (round.failures.length > 0 && successesRef.current.length === 0) {
          const kind = classifyScanError(round.failures[0].error);
          // Cancellation is user-initiated and handled by the cancel path.
          if (kind === "cancelled") {
            return;
          }
          if (kind === "disconnected") {
            log.error("scan error: device disconnected", {
              err: round.failures[0].error.message,
              // A device dropping mid-scan happens in the field; it is not a bug to pick up.
              report: false,
            });
            trackProductEvent("measurement:scan_fail", {
              reason: "disconnected",
              devices: pendingDevices.length,
              dispatch: Boolean(activePlan),
            });
            toast.error(t("measurementFlow:measurementNode.toast.deviceDisconnected"));
            return;
          }
          log.error("scan error", { err: round.failures[0].error.message });
          trackProductEvent("measurement:scan_fail", {
            reason: "scan_error",
            devices: pendingDevices.length,
            dispatch: Boolean(activePlan),
          });
          toast.error(t("measurementFlow:measurementNode.toast.scanError"));
          return;
        }
        if (round.failures.length === 0) {
          completeWithSuccesses();
        }
        // Mixed round: the partial-failure state in MeasurementNode offers
        // continue-with-successful / retry-failed.
      } catch (error) {
        if (!isCurrent()) return;
        log.error("scan error", { err: (error as Error)?.message });
        trackProductEvent("measurement:scan_fail", {
          reason: "scan_error",
          devices: pendingDevices.length,
          dispatch: Boolean(activePlan),
        });
        toast.error(t("measurementFlow:measurementNode.toast.scanError"));
      }
    } finally {
      attempt.pending = false;
    }
  };

  return {
    device: devices[0] ?? null,
    devices,
    protocol,
    isScanning,
    deviceStates,
    lastRound,
    succeededCount: successesRef.current.length,
    startScan,
    cancelScan,
    completeWithSuccesses,
    openDeviceSheet,
    scanProgress,
    scanStartedAt,
    plannedTimings,
  };
}
