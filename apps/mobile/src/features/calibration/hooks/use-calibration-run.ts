import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { v4 as uuidv4 } from "uuid";
import {
  calibrationRefusal,
  canSendAgain,
} from "~/features/calibration/domain/calibration-refusal";
import type { CalibrationRefusal } from "~/features/calibration/domain/calibration-refusal";
import type {
  CapturedReadings,
  WriteObstacle,
  WriteOutcome,
} from "~/features/calibration/domain/calibration-session";
import { writeReportOf } from "~/features/calibration/domain/write-report";
import { useCalibrationSessionStore } from "~/features/calibration/stores/use-calibration-session-store";
import { useSensorWriteStore } from "~/features/calibration/stores/use-sensor-write-store";
import type { RegisterableSensor } from "~/features/connection/domain/sensor-registration";
import type { DeviceCommandExecutor } from "~/features/connection/services/device-command-executor";
import { getConnectedDevices } from "~/features/connection/services/device-connection-manager/device-queries";
import { orpc } from "~/shared/api/orpc";
import { createLogger } from "~/shared/observability/logger";
import type { Device } from "~/shared/types/device";

import type {
  CalibrationDefinitionVersion,
  CalibrationRunPayload,
  DeviceCalibration,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import {
  blocksInForce,
  zReportedFirmwareVersion,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { IotDevice } from "@repo/api/domains/iot/iot.schema";
import type {
  CalibrationWriteResults,
  CommandResult,
  DeviceIdentity,
  IDeviceDriver,
} from "@repo/iot";
import { AMBIT_COMMANDS, AmbitDriver, writeCalibrationBlocks } from "@repo/iot";

import { useCalibrationCapture } from "./use-calibration-capture";
import type { CaptureOutcome } from "./use-calibration-capture";

const log = createLogger("calibration");

// The server fits the run inside this request. It stops the function that computes the fit at 45 s
// (`timeout` of `calibration_sandbox` in infrastructure/env); the other 15 s are for the rest of
// the call, and the load balancer drops any request at 60 s.
const CREATE_RUN_TIMEOUT_MS = 60_000;

export interface CalibrationRunTarget {
  /** The phone's connection to the sensor. */
  device: Device;
  executor: DeviceCommandExecutor | undefined;
  identity: DeviceIdentity | undefined;
  /** The device the sensor is registered as, which the run is recorded against. */
  sensor: IotDevice;
  family: RegisterableSensor;
  definitionId: string;
  /** The version a run started now would use; one under way keeps the version it started with. */
  version: CalibrationDefinitionVersion;
  /** What the connected sensor reports itself as, which the server holds against the device's serial. */
  reportedSerial: string | undefined;
}

interface LastWriteReport {
  outcome: WriteOutcome;
  /** Null once the server took it. */
  refusal: CalibrationRefusal | null;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Whatever a check read, whether it finished or was cut short. */
function readingsOf(outcome: CaptureOutcome): CalibrationRunPayload {
  return outcome.kind === "captured" ? outcome.payload : outcome.partial;
}

async function isStillConnected(device: Device): Promise<boolean> {
  const connected = await getConnectedDevices().catch(() => []);
  return connected.some((candidate) => candidate.id === device.id);
}

/**
 * A unit that does not answer leaves the state after the write out, rather than failing it. An
 * Ambit's state comes from the restart the write's readback already spent; one that failed is not
 * tried again, and only a write that reached no readback restarts the unit for it.
 */
async function readPostWriteInfo(
  driver: IDeviceDriver,
  readbackRestart: CommandResult<unknown> | undefined,
): Promise<Record<string, unknown> | undefined> {
  try {
    if (driver instanceof AmbitDriver) {
      if (readbackRestart === undefined) {
        return { ...(await driver.readDeviceState()) };
      }
      if (!readbackRestart.success || typeof readbackRestart.data !== "string") {
        return undefined;
      }
      return { ...(await driver.readDeviceState(readbackRestart.data)) };
    }
    const identity = await driver.getDeviceIdentity?.();
    return identity === undefined ? undefined : { ...identity.raw };
  } catch {
    return undefined;
  }
}

/**
 * One calibration run on the phone, from the sensor's readings to the write and its record. The
 * server records the run and computes its fit, so nothing here runs without a connection.
 */
export function useCalibrationRun(target: CalibrationRunTarget) {
  const { device, executor, identity, sensor, family, definitionId, reportedSerial } = target;
  const queryClient = useQueryClient();
  const session = useCalibrationSessionStore();
  const [sessionId] = useState(() => uuidv4());
  const version = session.version ?? target.version;
  const holdSensor = useSensorWriteStore((s) => s.hold);
  const releaseSensor = useSensorWriteStore((s) => s.release);
  const capture = useCalibrationCapture(version.captureProcedure, device, executor);

  const { open, close } = session;
  useEffect(() => {
    open(sessionId);
    return () => close(sessionId);
  }, [open, close, sessionId]);

  /** False once the operator left the run, when nobody is there to go on with it. */
  function isOngoing(): boolean {
    const { sessionId: openSession, phase } = useCalibrationSessionStore.getState();
    return openSession === sessionId && phase !== "ended";
  }

  const invalidateHistory = () =>
    queryClient.invalidateQueries({ queryKey: orpc.iot.key() }).catch(() => undefined);

  const createRun = useMutation(
    orpc.iot.createCalibrationRun.mutationOptions({
      networkMode: "always",
      context: { timeoutMs: CREATE_RUN_TIMEOUT_MS },
    }),
  );
  const approveRun = useMutation(
    orpc.iot.approveCalibrationRun.mutationOptions({ networkMode: "always" }),
  );
  const rejectRun = useMutation(
    orpc.iot.rejectCalibrationRun.mutationOptions({ networkMode: "always" }),
  );
  const reportWrite = useMutation(
    orpc.iot.reportDeviceCalibrationWrite.mutationOptions({ networkMode: "always" }),
  );

  // A version the contract would refuse is left out rather than failing the run.
  const parsedFirmware = zReportedFirmwareVersion.safeParse(identity?.firmwareVersion);
  const firmwareVersion = parsedFirmware.success ? parsedFirmware.data : undefined;

  /** An Ambit's stored configuration, as the web bench records it; any other unit's hello. */
  async function readPreRunInfo(): Promise<Record<string, unknown>> {
    try {
      const driver = await executor?.calibrationDriver();
      if (driver instanceof AmbitDriver) {
        return { ...(await driver.readDeviceState()) };
      }
    } catch {
      // A unit that does not answer is recorded with what it said when it connected.
    }
    return { ...identity?.raw };
  }

  async function start() {
    session.started(sessionId, version);
    const preInfo = await readPreRunInfo();
    if (!isOngoing()) return;

    const outcome = await capture.capture();
    if (outcome.kind !== "captured") {
      session.captureEnded(sessionId, outcome);
      return;
    }

    await submit({ payload: outcome.payload, skipped: outcome.skipped, preInfo, reportedSerial });
  }

  /** The readings are kept when this does not arrive, so a failed upload never costs a rerun. */
  async function submit(readings: CapturedReadings) {
    session.captured(sessionId, readings);
    try {
      const run = await createRun.mutateAsync({
        deviceId: sensor.id,
        definitionId,
        definitionVersion: version.version,
        payload: readings.payload,
        skippedSeries: readings.skipped.length > 0 ? readings.skipped : undefined,
        firmwareVersion,
        reportedSerial: readings.reportedSerial,
        preInfo: readings.preInfo,
      });
      session.recorded(sessionId, run);
    } catch (error) {
      session.submitFailed(sessionId, calibrationRefusal(error));
    } finally {
      void invalidateHistory();
    }
  }

  async function retrySubmit() {
    const { readings } = useCalibrationSessionStore.getState();
    if (readings === null) return;
    await submit(readings);
  }

  async function approve(runId: string) {
    try {
      session.approved(sessionId, await approveRun.mutateAsync({ runId }));
    } catch (error) {
      session.decisionFailed(sessionId, calibrationRefusal(error));
    } finally {
      void invalidateHistory();
    }
  }

  async function reject(runId: string) {
    try {
      await rejectRun.mutateAsync({ runId });
      session.rejected(sessionId);
    } catch (error) {
      session.decisionFailed(sessionId, calibrationRefusal(error));
    } finally {
      void invalidateHistory();
    }
  }

  /**
   * The coefficients are on the unit by the time this can fail, so it records without writing
   * again; a refusal is what it answers with.
   */
  async function report(
    calibration: DeviceCalibration,
    writeId: string,
    writtenSerial: string | undefined,
    { results, postInfo, verification }: WriteOutcome,
  ): Promise<CalibrationRefusal | null> {
    try {
      await reportWrite.mutateAsync({
        calibrationId: calibration.id,
        writeId,
        ...writeReportOf(results),
        postInfo,
        verification,
        reportedSerial: writtenSerial,
      });
      return null;
    } catch (error) {
      return calibrationRefusal(error);
    } finally {
      void invalidateHistory();
    }
  }

  /** The procedure's check once something reached the unit; a stop keeps what it read. */
  async function check(
    results: CalibrationWriteResults,
  ): Promise<CalibrationRunPayload | undefined> {
    const hasCheck = (version.captureProcedure.verify?.length ?? 0) > 0;
    const wroteSomething = Object.values(results).some((result) => result.verified);
    if (!hasCheck || !wroteSomething) return undefined;

    session.checking(sessionId, results);
    const readings = readingsOf(await capture.verify());
    return Object.keys(readings).length > 0 ? readings : undefined;
  }

  /** Sends the last write's report again, with what the unit reported after it and its check read. */
  async function reportLastWrite(): Promise<LastWriteReport | null> {
    const { calibration, writeId, writtenSerial, writeResults, postInfo, verification } =
      useCalibrationSessionStore.getState();
    if (calibration === null || writeId === null || writeResults === null) return null;

    const outcome: WriteOutcome = {
      results: writeResults,
      postInfo: postInfo ?? undefined,
      verification: verification ?? undefined,
    };
    return { outcome, refusal: await report(calibration, writeId, writtenSerial, outcome) };
  }

  /** The next write replaces what the last one's report is built from, so it gets one more try. */
  async function settleLastWrite() {
    const { lastWriteEnd } = useCalibrationSessionStore.getState();
    const isUnsent = lastWriteEnd?.kind === "unrecorded" && canSendAgain(lastWriteEnd.refusal);
    if (!isUnsent) return;

    const reported = await reportLastWrite();
    if (reported !== null) session.lastWriteReported(sessionId, reported.refusal);
  }

  async function write(calibration: DeviceCalibration) {
    if (executor === undefined) {
      session.writeUnsent(sessionId, { kind: "disconnected" });
      return;
    }

    session.writeRequested(sessionId);
    await settleLastWrite();
    if (!isOngoing()) return;

    let driver: IDeviceDriver;
    try {
      driver = await executor.calibrationDriver();
    } catch (error) {
      const obstacle: WriteObstacle = (await isStillConnected(device))
        ? { kind: "failed", message: messageOf(error) }
        : { kind: "disconnected" };
      if (isOngoing()) session.writeUnsent(sessionId, obstacle);
      return;
    }

    if (!isOngoing()) return;
    holdSensor(sensor.id);
    try {
      await writeOver(driver, calibration);
    } finally {
      releaseSensor(sensor.id);
    }
  }

  async function writeOver(driver: IDeviceDriver, calibration: DeviceCalibration) {
    const writeId = uuidv4();
    session.writeStarted(sessionId, writeId, reportedSerial);

    let results: CalibrationWriteResults;
    let readbackRestart: CommandResult<unknown> | undefined;
    try {
      results = await writeCalibrationBlocks(driver, family, blocksInForce(calibration), {
        onSharedReadback: (command, result) => {
          if (command === AMBIT_COMMANDS.REBOOT) readbackRestart = result;
        },
      });
    } catch (error) {
      // A connection lost mid-write takes the driver with it, so nothing says how far it got.
      log.warn("write broke off", { err: messageOf(error) });
      session.writeBrokenOff(sessionId);
      return;
    }

    // Read before the check starts: a check is operator-paced and the phone may not outlive it.
    const postInfo = await readPostWriteInfo(driver, readbackRestart);
    const refusal = await report(calibration, writeId, reportedSerial, {
      results,
      postInfo,
      verification: undefined,
    });

    // Closed while writing: the write is on record, and nobody is left to answer a check.
    if (!isOngoing()) return;

    const verification = await check(results);
    const outcome: WriteOutcome = { results, postInfo, verification };
    // A check the server did not take stays open to record again, as a failed first report does.
    const standingRefusal =
      refusal ??
      (verification === undefined
        ? null
        : await report(calibration, writeId, reportedSerial, outcome));
    if (standingRefusal !== null) {
      session.writeUnrecorded(sessionId, outcome, standingRefusal);
      return;
    }

    session.writeRecorded(sessionId, outcome);
  }

  async function retryReport() {
    const reported = await reportLastWrite();
    if (reported === null) return;

    const { outcome, refusal } = reported;
    if (refusal === null) {
      session.writeRecorded(sessionId, outcome);
    } else {
      session.writeUnrecorded(sessionId, outcome, refusal);
    }
  }

  function leaveUnwritten() {
    session.leftUnwritten(sessionId);
  }

  function writeAgain() {
    session.writeAgain(sessionId);
  }

  /** Stop whatever runs on the sensor, and end a session that had not ended as cancelled. */
  async function leave() {
    await capture.leave();
    if (isOngoing()) session.cancelled(sessionId);
  }

  return {
    session,
    version,
    capture,
    start,
    retrySubmit,
    approve,
    reject,
    write,
    writeAgain,
    leaveUnwritten,
    retryReport,
    leave,
    isDeciding: approveRun.isPending || rejectRun.isPending,
  };
}
