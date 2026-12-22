import { useMutation, useQueryClient } from "@tanstack/react-query";
import { v4 as uuidv4 } from "uuid";
import { calibrationRefusal } from "~/features/calibration/domain/calibration-refusal";
import type { CalibrationRefusal } from "~/features/calibration/domain/calibration-refusal";
import { writeReportOf } from "~/features/calibration/domain/write-report";
import { useCalibrationSessionStore } from "~/features/calibration/stores/use-calibration-session-store";
import type { RegisterableSensor } from "~/features/connection/domain/sensor-registration";
import type { DeviceCommandExecutor } from "~/features/connection/services/device-command-executor";
import { getConnectedDevices } from "~/features/connection/services/device-connection-manager/device-queries";
import { orpc } from "~/shared/api/orpc";
import type { Device } from "~/shared/types/device";

import type {
  CalibrationDefinitionVersion,
  CalibrationRunPayload,
  DeviceCalibration,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { zReportedFirmwareVersion } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { IotDevice } from "@repo/api/domains/iot/iot.schema";
import type { CalibrationWriteResults, DeviceIdentity, IDeviceDriver } from "@repo/iot";
import { writeCalibrationBlocks } from "@repo/iot";

import { useCalibrationCapture } from "./use-calibration-capture";
import type { CaptureOutcome } from "./use-calibration-capture";

export interface CalibrationRunTarget {
  /** The phone's connection to the sensor. */
  device: Device;
  executor: DeviceCommandExecutor | undefined;
  identity: DeviceIdentity | undefined;
  /** The device the sensor is registered as, which the run is recorded against. */
  sensor: IotDevice;
  family: RegisterableSensor;
  definitionId: string;
  version: CalibrationDefinitionVersion;
  /** What the sensor reported itself as, which the server holds against the device's serial. */
  reportedSerial: string | undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function readingsOf(outcome: CaptureOutcome): CalibrationRunPayload | undefined {
  return outcome.kind === "captured" && Object.keys(outcome.payload).length > 0
    ? outcome.payload
    : undefined;
}

async function isStillConnected(device: Device): Promise<boolean> {
  const connected = await getConnectedDevices().catch(() => []);
  return connected.some((candidate) => candidate.id === device.id);
}

/** A unit that does not answer leaves the state after the write out, rather than failing it. */
async function readPostWriteInfo(
  driver: IDeviceDriver,
): Promise<Record<string, unknown> | undefined> {
  try {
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
  const { device, executor, identity, sensor, family, definitionId, version, reportedSerial } =
    target;
  const queryClient = useQueryClient();
  const session = useCalibrationSessionStore();
  const capture = useCalibrationCapture(version.captureProcedure, device, executor);

  const invalidateHistory = () =>
    queryClient.invalidateQueries({ queryKey: orpc.iot.key() }).catch(() => undefined);

  const createRun = useMutation(
    orpc.iot.createCalibrationRun.mutationOptions({ networkMode: "always" }),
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

  async function start() {
    session.start();
    const outcome = await capture.capture();
    if (outcome.kind !== "captured") {
      session.captureEnded(outcome);
      return;
    }

    session.captured();
    try {
      const run = await createRun.mutateAsync({
        deviceId: sensor.id,
        definitionId,
        definitionVersion: version.version,
        payload: outcome.payload,
        skippedSeries: outcome.skipped.length > 0 ? outcome.skipped : undefined,
        firmwareVersion,
        reportedSerial,
        preInfo: { ...identity?.raw },
      });
      session.recorded(run);
    } catch (error) {
      session.refused(calibrationRefusal(error));
    } finally {
      void invalidateHistory();
    }
  }

  async function approve(runId: string) {
    try {
      session.approved(await approveRun.mutateAsync({ runId }));
    } catch (error) {
      session.refused(calibrationRefusal(error));
    } finally {
      void invalidateHistory();
    }
  }

  async function reject(runId: string) {
    try {
      await rejectRun.mutateAsync({ runId });
      session.rejected();
    } catch (error) {
      session.refused(calibrationRefusal(error));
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
    results: CalibrationWriteResults,
    postInfo: Record<string, unknown> | undefined,
    verification?: CalibrationRunPayload,
  ): Promise<CalibrationRefusal | null> {
    try {
      await reportWrite.mutateAsync({
        calibrationId: calibration.id,
        writeId,
        ...writeReportOf(results),
        postInfo,
        verification,
        reportedSerial,
      });
      return null;
    } catch (error) {
      return calibrationRefusal(error);
    } finally {
      void invalidateHistory();
    }
  }

  async function write(calibration: DeviceCalibration) {
    if (executor === undefined) {
      session.disconnected();
      return;
    }

    const writeId = uuidv4();
    session.writeStarted(writeId);

    let driver: IDeviceDriver;
    let results: CalibrationWriteResults;
    try {
      driver = await executor.calibrationDriver();
      results = await writeCalibrationBlocks(driver, family, calibration.blocks);
    } catch (error) {
      if (await isStillConnected(device)) {
        session.captureEnded({ kind: "failed", message: messageOf(error) });
      } else {
        session.disconnected();
      }
      return;
    }

    const postInfo = await readPostWriteInfo(driver);
    const refusal = await report(calibration, writeId, results, postInfo);
    if (refusal !== null) {
      session.writeUnrecorded(results, refusal);
      return;
    }

    // A check is operator-paced and the phone may not outlive it, so the write is recorded first.
    const hasCheck = (version.captureProcedure.verify?.length ?? 0) > 0;
    const wroteSomething = Object.values(results).some((result) => result.verified);
    if (hasCheck && wroteSomething) {
      session.checking(results);
      const checked = readingsOf(await capture.verify());
      if (checked !== undefined) {
        await report(calibration, writeId, results, postInfo, checked);
      }
    }
    session.writeRecorded(results);
  }

  async function retryReport(
    calibration: DeviceCalibration,
    writeId: string,
    results: CalibrationWriteResults,
  ) {
    const refusal = await report(calibration, writeId, results, undefined);
    if (refusal === null) {
      session.writeRecorded(results);
    } else {
      session.writeUnrecorded(results, refusal);
    }
  }

  /** Stop whatever runs on the sensor, and end a session that had not ended as cancelled. */
  async function leave() {
    await capture.leave();
    if (useCalibrationSessionStore.getState().phase !== "ended") {
      session.cancelled();
    }
  }

  return {
    session,
    capture,
    start,
    approve,
    reject,
    write,
    retryReport,
    leave,
    isDeciding: approveRun.isPending || rejectRun.isPending,
  };
}
