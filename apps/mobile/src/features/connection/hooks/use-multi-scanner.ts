import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { connectionKeys } from "~/features/connection/services/connection-keys";
import { partitionScanOutcomes } from "~/features/connection/services/scan-manager/utils/partition-scan-outcomes";
import type {
  DeviceScanFailure,
  DeviceScanResult,
} from "~/features/connection/services/scan-manager/utils/partition-scan-outcomes";
import { useScannerCommandExecutorStore } from "~/features/connection/stores/use-scanner-command-executor-store";
import type { DeviceCommandOutcome } from "~/features/connection/stores/use-scanner-command-executor-store";
import { i18n } from "~/shared/i18n";
import type { Device } from "~/shared/types/device";

import type { DeviceIdentity } from "@repo/iot";
import { runnable } from "@repo/multispeq-protocol/schedule";

export type DeviceScanStatus = "idle" | "scanning" | "done" | "error";

export interface DeviceScanState {
  device: Device;
  identity?: DeviceIdentity;
  timing?: import("~/features/connection/stores/use-scanner-command-executor-store").DeviceExecutorEntry["timing"];
  receiving?: boolean;
  startedAt?: number;
  status: DeviceScanStatus;
  error?: Error;
}

export interface MultiScanRound {
  successes: DeviceScanResult[];
  failures: DeviceScanFailure[];
}

/** One device's payload for a scan round; devices without one sit the round out. */
export interface ScanAssignment {
  device: Device;
  command: string | object;
  family?: unknown;
  /** Provenance of the payload (dispatch rounds), threaded to the upload. */
  protocolId?: string;
  protocolName?: string;
}

/**
 * Multi-scan (see CONTEXT.md): run each assignment's command on its device in
 * parallel (the broadcast form assigns one protocol to every device).
 * Per-device outcomes; one failing device doesn't block the others. The round
 * always resolves; failures are data, not exceptions, so the caller keeps
 * successes accumulated across retry rounds and decides between
 * continue-with-successful and retry-failed.
 */
export function useMultiScanner() {
  const executors = useScannerCommandExecutorStore((s) => s.executors);
  const client = useQueryClient();

  const mutation = useMutation({
    networkMode: "always",
    mutationFn: async ({
      roundId,
      assignments,
      prefailed,
      broadcast,
    }: {
      roundId: number;
      broadcast: boolean;
      assignments: ScanAssignment[];
      prefailed: DeviceScanFailure[];
    }): Promise<MultiScanRound> => {
      const current = () => useScannerCommandExecutorStore.getState().roundId === roundId;
      const { executeCommandOn, failPreflight } = useScannerCommandExecutorStore.getState();
      const outcomes = await Promise.all(
        assignments.map(
          async ({ device, command, family, protocolId }): Promise<DeviceCommandOutcome> => {
            const entry = () => useScannerCommandExecutorStore.getState().executors.get(device.id);
            const initial = entry();
            try {
              if (!current()) throw new Error("Measurement cancelled");
              if (!initial) throw new Error("Device disconnected");
              if ((broadcast || family || protocolId) && !runnable(command, family))
                throw new Error(i18n.t("measurementFlow:measurementNode.scanning.unavailable"));
              if (broadcast || family || protocolId) {
                const identity = initial.identity ?? (await initial.executor.getIdentity());
                if (!current() || entry()?.isCancelled) throw new Error("Measurement cancelled");
                if (entry()?.executor !== initial.executor) throw new Error("Device disconnected");
                if (identity.commandsOnly)
                  throw new Error(i18n.t("measurementFlow:measurementNode.scanning.commandsOnly"));
                if (family && identity.family !== family)
                  throw new Error(i18n.t("measurementFlow:measurementNode.scanning.mismatch"));
              }
              const result = await executeCommandOn(device.id, command);
              return { device, status: "fulfilled", result };
            } catch (reason) {
              const error = reason instanceof Error ? reason : new Error(String(reason));
              if (current() && entry()?.executor === initial?.executor && entry()?.isExecuting)
                failPreflight(device.id, error);
              return { device, status: "rejected", error };
            }
          },
        ),
      );
      // Cancel the whole round, including any device that finished before its peers.
      if (!current())
        return {
          successes: [],
          failures: [...assignments, ...prefailed].map(({ device }) => ({
            device,
            error: new Error("Measurement cancelled"),
          })),
        };

      const round = partitionScanOutcomes(outcomes);
      round.failures.push(...prefailed);

      // Scan replies embed the battery level; patch each device's battery
      // cache so consumers stay fresh without re-firing the battery command.
      for (const success of round.successes) {
        const pct = (success.result as { device_battery?: unknown } | undefined)?.device_battery;
        if (typeof pct === "number") {
          client.setQueryData(connectionKeys.battery(success.device.id), pct);
        }
      }

      return round;
    },
  });

  const deviceStates = useMemo<DeviceScanState[]>(
    () =>
      Array.from(executors.values(), (entry) => ({
        device: entry.device,
        identity: entry.identity,
        timing: entry.timing,
        startedAt: entry.scanStartedAt,
        receiving: entry.progress?.phase === "receiving",
        status: entry.isExecuting
          ? "scanning"
          : entry.error
            ? "error"
            : entry.commandResponse
              ? "done"
              : "idle",
        error: entry.error,
      })),
    [executors],
  );

  // Reserve the round before React Query defers the mutation by a microtask.
  function startRound(
    assignments: ScanAssignment[],
    prefailed: DeviceScanFailure[] = [],
    broadcast = false,
  ) {
    const roundId = useScannerCommandExecutorStore
      .getState()
      .beginRound([...assignments, ...prefailed]);
    return mutation.mutateAsync({ roundId, assignments, prefailed, broadcast });
  }

  return {
    executeScanAll: (
      protocol: { code: Record<string, unknown>[]; family?: unknown },
      devices: Device[],
    ) =>
      startRound(
        devices.map((device) => ({ device, command: protocol.code, family: protocol.family })),
        [],
        true,
      ),
    executeScanAssignments: (assignments: ScanAssignment[], prefailed?: DeviceScanFailure[]) =>
      startRound(assignments, prefailed),
    deviceStates,
    isScanning: mutation.isPending,
    lastRound: mutation.data,
    reset: () => {
      mutation.reset();
      useScannerCommandExecutorStore.getState().reset();
    },
    cancelAll: () => {
      mutation.reset();
      return useScannerCommandExecutorStore.getState().cancelAll();
    },
  };
}
