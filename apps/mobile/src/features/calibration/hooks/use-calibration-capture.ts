import { useCallback, useEffect, useRef, useState } from "react";
import type { CaptureFailure } from "~/features/calibration/domain/calibration-session";
import { toRunPayload } from "~/features/calibration/domain/run-payload";
import type { DeviceCommandExecutor } from "~/features/connection/services/device-command-executor";
import { getConnectedDevices } from "~/features/connection/services/device-connection-manager/device-queries";
import type { Device } from "~/shared/types/device";

import type {
  CalibrationRunPayload,
  SkippedSeriesList,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { CaptureProcedure, IDeviceDriver, ProcedureProgress } from "@repo/iot";
import {
  DUT_ROLE,
  ProcedureAborted,
  bindDeviceSetpoints,
  runCaptureProcedure,
  runVerificationProcedure,
} from "@repo/iot";

import { useCalibrationOperator } from "./use-calibration-operator";

/** A failure keeps what was read before it, which a check still reports. */
export type CaptureOutcome =
  | { kind: "captured"; payload: CalibrationRunPayload; skipped: SkippedSeriesList }
  | (CaptureFailure & { partial: CalibrationRunPayload });

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function isStillConnected(device: Device): Promise<boolean> {
  const connected = await getConnectedDevices().catch(() => []);
  return connected.some((candidate) => candidate.id === device.id);
}

/**
 * Runs a calibration's procedure on the one sensor under test, through the driver its
 * connection bound. The sensor is the whole rig: the phone drives no bench instrument.
 */
export function useCalibrationCapture(
  procedure: CaptureProcedure | undefined,
  device: Device,
  executor: DeviceCommandExecutor | undefined,
) {
  const [events, setEvents] = useState<ProcedureProgress[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  const [mayStillBeOn, setMayStillBeOn] = useState(false);
  const operator = useCalibrationOperator();

  // One phase at a time: a second start while one is in flight would drive the sensor from
  // two procedures at once.
  const inFlightRef = useRef<Promise<CaptureOutcome> | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  // Set when the sensor's connection went away under a run, so its stop reads as a disconnect.
  const lostRef = useRef(false);
  // What a phase could not confirm back at zero, which the next one tries again.
  const leftDrivenRef = useRef<readonly string[]>([]);

  const cancelOperator = operator.cancel;
  const stop = useCallback(() => {
    controllerRef.current?.abort();
    cancelOperator();
  }, [cancelOperator]);

  const isExecutorGone = executor === undefined;
  useEffect(() => {
    if (!isExecutorGone || controllerRef.current === null) return;
    lostRef.current = true;
    stop();
  }, [isExecutorGone, stop]);

  const runPhase = useCallback(
    (
      run: typeof runCaptureProcedure,
      readFirst?: (driver: IDeviceDriver) => Promise<void>,
    ): Promise<CaptureOutcome> => {
      if (inFlightRef.current) {
        return inFlightRef.current;
      }
      if (procedure === undefined || executor === undefined) {
        return Promise.resolve({ kind: "disconnected", partial: {} });
      }

      const controller = new AbortController();
      controllerRef.current = controller;
      lostRef.current = false;
      setIsRunning(true);
      setEvents([]);

      const runAndRest = async (): Promise<CaptureOutcome> => {
        let setpoint: ReturnType<typeof bindDeviceSetpoints>;

        try {
          const driver = await executor.calibrationDriver();
          await readFirst?.(driver);
          setpoint = bindDeviceSetpoints(driver, leftDrivenRef.current);
          const result = await run(procedure, {
            rig: {
              [DUT_ROLE]: setpoint === undefined ? { read: driver } : { read: driver, setpoint },
            },
            operator: operator.port,
            signal: controller.signal,
            onProgress: (event) => setEvents((previous) => [...previous, event]),
          });
          return {
            kind: "captured",
            payload: toRunPayload(result.payload),
            skipped: result.skipped,
          };
        } catch (caught) {
          const partial =
            caught instanceof ProcedureAborted ? toRunPayload(caught.partial.payload) : {};
          if (lostRef.current || !(await isStillConnected(device))) {
            return { kind: "disconnected", partial };
          }
          // A stop declines the prompt the interpreter waited on, whatever it unwinds with.
          if (controller.signal.aborted) {
            return { kind: "stopped", partial };
          }
          const reason = caught instanceof ProcedureAborted ? caught.reason : caught;
          return { kind: "failed", message: messageOf(reason), partial };
        } finally {
          // A setpoint left driven after an aborted run is what the sensor must never keep.
          await setpoint?.rest().catch(() => undefined);
          leftDrivenRef.current = setpoint?.driven ?? leftDrivenRef.current;
          setMayStillBeOn(leftDrivenRef.current.length > 0);
          controllerRef.current = null;
          inFlightRef.current = null;
          setIsRunning(false);
        }
      };

      const attempt = runAndRest().then((outcome): CaptureOutcome => {
        // The last reading was in and the sensor was being put to rest when the operator stopped.
        const isStoppedAtRest =
          outcome.kind === "captured" && controller.signal.aborted && !lostRef.current;
        return isStoppedAtRest ? { kind: "stopped", partial: outcome.payload } : outcome;
      });

      inFlightRef.current = attempt;
      return attempt;
    },
    [device, executor, operator.port, procedure],
  );

  /** `readFirst` reads the unit ahead of the first step, which a stop meanwhile never reaches. */
  const capture = useCallback(
    (readFirst: (driver: IDeviceDriver) => Promise<void>) =>
      runPhase(runCaptureProcedure, readFirst),
    [runPhase],
  );
  const verify = useCallback(() => runPhase(runVerificationProcedure), [runPhase]);

  /**
   * Stop and wait for the interpreter to let go of the sensor. True when that cut a phase short
   * and the sensor's light may still be on.
   */
  const leave = useCallback(async () => {
    const inFlight = inFlightRef.current;
    stop();
    await inFlight;
    return inFlight !== null && leftDrivenRef.current.length > 0;
  }, [stop]);

  const stopRef = useRef(stop);
  stopRef.current = stop;
  useEffect(() => () => stopRef.current(), []);

  return { events, isRunning, mayStillBeOn, operator, capture, verify, stop, leave };
}
