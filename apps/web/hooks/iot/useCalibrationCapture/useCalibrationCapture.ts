"use client";

import { useCalibrationOperator } from "@/hooks/iot/useCalibrationOperator/useCalibrationOperator";
import { useCalibrationRig } from "@/hooks/iot/useCalibrationRig/useCalibrationRig";
import type { RestFailure } from "@/hooks/iot/useCalibrationRig/useCalibrationRig";
import { useCalibrationRigDeclarations } from "@/hooks/iot/useCalibrationRigDeclarations/useCalibrationRigDeclarations";
import { useIotConnections } from "@/hooks/iot/useIotConnections/useIotConnections";
import { useMyBenchInstrumentDeclarations } from "@/hooks/iot/useMyBenchInstrumentDeclarations/useMyBenchInstrumentDeclarations";
import { useCallback, useEffect, useRef, useState } from "react";

import type {
  CalibrationFamily,
  CalibrationRunPayload,
  SkippedSeriesList,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { identifyUnit } from "@repo/api/domains/iot/iot.schema";
import type { ReasonRefusal } from "@repo/api/shared/errors";
import type {
  CaptureProcedure,
  CapturePayload,
  ProcedureDevice,
  ProcedureProgress,
  UnitNameWrite,
} from "@repo/iot";
import {
  ProcedureAborted,
  UnitNameMismatch,
  runCaptureProcedure,
  runVerificationProcedure,
} from "@repo/iot";
import type { SerialPort } from "@repo/iot/transport/web";

/** The interpreter never yields null cells in practice; the contract has no room for them. */
export function toRunPayload(payload: CapturePayload): CalibrationRunPayload {
  const result: CalibrationRunPayload = {};
  for (const [series, rows] of Object.entries(payload)) {
    result[series] = rows.map((row) =>
      Object.fromEntries(Object.entries(row).filter(([, cell]) => cell !== null)),
    );
  }
  return result;
}

/** How a phase ended. Anything short of captured carries what the bench had read by then. */
export type PhaseResult =
  | {
      kind: "captured";
      payload: CalibrationRunPayload;
      skipped: SkippedSeriesList;
      unitName?: UnitNameWrite;
    }
  | PhaseFailure;

export type PhaseFailure =
  | { kind: "stopped"; partial: CalibrationRunPayload }
  | { kind: "disconnected" }
  | { kind: "noProcedure" }
  | {
      kind: "failed";
      message: string;
      partial: CalibrationRunPayload;
      /** A failure the bench names by a listed reason code, with the values its sentence needs. */
      reason?: ReasonRefusal;
    };

function reasonOf(caught: unknown): ReasonRefusal | undefined {
  const cause = caught instanceof ProcedureAborted ? caught.reason : caught;
  return cause instanceof UnitNameMismatch
    ? { code: cause.code, details: { ...cause.details } }
    : undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Owned here because a definition's author needs the same half when trying a procedure at the bench. */
export function useCalibrationCapture(
  procedure: CaptureProcedure | undefined,
  family: CalibrationFamily,
  /** The device this session is for, or null at a bench that identifies units as they come. */
  serialNumber: string | null,
  /** The calibration the procedure belongs to, through which its rig's declared revisions are read. */
  definitionId: string | null,
) {
  const [events, setEvents] = useState<ProcedureProgress[]>([]);
  const [failure, setFailure] = useState<PhaseFailure | null>(null);
  const [isRunning, setIsRunning] = useState(false);

  // The drivers outlive this hook's own teardown, which rests the bench through them first.
  const connections = useIotConnections(family, { destroyOnUnmount: false, asksSerial: true });
  const operator = useCalibrationOperator();
  const connection = connections.connections.at(0);

  // One phase at a time: a second start while one is in flight would drive the bench from
  // two procedures at once. Refs, because stopping and leaving have to reach the run in
  // flight without being rebuilt every time one starts or ends.
  const inFlightRef = useRef<Promise<PhaseResult> | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  const cancelOperator = operator.cancel;

  /** Between two things the interpreter was about to do, or out of the prompt it waits on. */
  const stop = useCallback(() => {
    controllerRef.current?.abort();
    cancelOperator();
  }, [cancelOperator]);

  const stopRef = useRef(stop);
  stopRef.current = stop;

  // Declared before the rig so that on unmount its cleanup runs first: a sweep has to be
  // stopped before the bench is rested under it, or a setpoint lands after the zero write.
  useEffect(() => {
    return () => stopRef.current();
  }, []);

  const declarations = useMyBenchInstrumentDeclarations();
  const rigDeclarations = useCalibrationRigDeclarations(
    definitionId,
    procedure?.instruments.flatMap(({ declaration }) => (declaration ? [declaration] : [])) ?? [],
  );
  const rig = useCalibrationRig(procedure, connection?.driver, {
    shutdownOnUnmount: false,
    declarations: declarations.data,
    rigDeclarations: rigDeclarations.declarations,
    isReadingRigDeclarations: rigDeclarations.isLoading,
    deviceName: connection?.label,
  });

  const unit =
    connection === undefined
      ? undefined
      : identifyUnit(connection.identity.deviceId, serialNumber, family);

  // The rig object is new on every render; the callbacks below hold the ref instead.
  const rigRef = useRef(rig);
  rigRef.current = rig;

  const runPhase = useCallback(
    (run: typeof runCaptureProcedure, device: ProcedureDevice): Promise<PhaseResult> => {
      if (inFlightRef.current) {
        return inFlightRef.current;
      }

      const refuse = (reason: PhaseFailure): Promise<PhaseResult> => {
        setFailure(reason);
        return Promise.resolve(reason);
      };
      if (!procedure) {
        return refuse({ kind: "noProcedure" });
      }
      // The port can be pulled between one phase and the next. Returning quietly here left
      // a finished sweep discarded and a step with no button on it at all.
      if (!connection) {
        return refuse({ kind: "disconnected" });
      }

      const controller = new AbortController();
      controllerRef.current = controller;
      setIsRunning(true);
      setFailure(null);
      setEvents([]);

      const measure = async (): Promise<PhaseResult> => {
        try {
          const result = await run(procedure, {
            rig: rigRef.current.bindings,
            operator: operator.port,
            device,
            signal: controller.signal,
            onProgress: (event) => setEvents((previous) => [...previous, event]),
          });
          return {
            kind: "captured",
            payload: toRunPayload(result.payload),
            skipped: result.skipped,
            ...(result.unitName !== undefined ? { unitName: result.unitName } : {}),
          };
        } catch (caught) {
          const partial =
            caught instanceof ProcedureAborted ? toRunPayload(caught.partial.payload) : {};
          // A stop declines the prompt the interpreter was waiting on, so whatever reason
          // it unwinds with underneath, the stop is what happened.
          const outcome: PhaseFailure = controller.signal.aborted
            ? { kind: "stopped", partial }
            : { kind: "failed", message: messageOf(caught), partial, reason: reasonOf(caught) };
          setFailure(outcome);
          return outcome;
        }
      };

      const attempt = (async (): Promise<PhaseResult> => {
        const outcome = await measure();
        // A lamp left driven after an aborted sweep is what a bench must never see.
        await rigRef.current.rest();
        controllerRef.current = null;
        inFlightRef.current = null;
        setIsRunning(false);

        // The last reading was in and the bench was being put to rest when the operator stopped.
        if (outcome.kind === "captured" && controller.signal.aborted) {
          const stopped: PhaseFailure = { kind: "stopped", partial: outcome.payload };
          setFailure(stopped);
          return stopped;
        }
        return outcome;
      })();

      inFlightRef.current = attempt;
      return attempt;
    },
    [connection, operator.port, procedure],
  );

  // The device is the one the run is recorded against, known only once the unit is.
  const capture = useCallback(
    (device: ProcedureDevice) => runPhase(runCaptureProcedure, device),
    [runPhase],
  );
  const verify = useCallback(
    (device: ProcedureDevice) => runPhase(runVerificationProcedure, device),
    [runPhase],
  );

  const disconnectAll = connections.disconnectAll;

  /** A batch is one setup and many units, so the instruments stay bound between them. */
  const releaseUnit = useCallback(async (): Promise<RestFailure[]> => {
    stop();
    await inFlightRef.current;

    // Rested, not shut down: a lamp must not be left driving current while someone has
    // their hands on the bench swapping hardware.
    const notAtRest = await rigRef.current.rest({ isReleasingDevice: true });
    await disconnectAll();

    return notAtRest;
  }, [disconnectAll, stop]);

  /** Stop, wait for the interpreter to let go, rest and close the bench, then release the device. */
  const leave = useCallback(async (): Promise<RestFailure[]> => {
    stop();
    await inFlightRef.current;

    const notAtRest = await rigRef.current.shutdownAll();
    await disconnectAll();

    return notAtRest;
  }, [disconnectAll, stop]);

  const leaveRef = useRef(leave);
  leaveRef.current = leave;

  // Walking away is the path an operator takes most often, and the one that would leave a
  // lamp driving current with no page left to turn it off.
  useEffect(() => {
    return () => {
      void leaveRef.current();
    };
  }, []);

  return {
    connection,
    unit,
    isConnecting: connections.isConnecting,
    connectError: connections.error,
    connect: () => void connections.connect("serial"),
    /** Opens the unit again on a port it was handed back on, with no chooser. */
    connectPort: (port: SerialPort) => connections.connect("serial", port),
    disconnect: () => void connections.disconnectAll(),
    rig,
    operator,
    /** Procedure loaded, a unit connected, every required role bound. */
    canStart: procedure !== undefined && connection !== undefined && rig.hasEveryRequiredRole,
    events,
    isRunning,
    failure,
    setFailure,
    capture,
    verify,
    stop,
    releaseUnit,
    leave,
  };
}
