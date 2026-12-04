import { Inject, Injectable, Logger } from "@nestjs/common";

import type { DevicePower } from "@repo/api/domains/iot/device-power.schema";
import type { DeviceMonitoring, MonitoringBucket } from "@repo/api/domains/iot/iot.schema";

import { AppError, Result, failure, success } from "../../../../common/utils/fp-utils";
import type { DeviceDataSource } from "../../../core/models/device-data.model";
import { IOT_DATABRICKS_PORT } from "../../../core/ports/databricks.port.ts";
import type { DatabricksPort } from "../../../core/ports/databricks.port.ts";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";
import { DeviceDataSourceService } from "../../services/device-data-source.service";
import { ReadableDeviceExperimentsService } from "../../services/readable-device-experiments.service";
import { GetDeviceBatteryUseCase } from "../get-device-battery/get-device-battery";
import { GetDeviceFirmwareHistoryUseCase } from "../get-device-firmware-history/get-device-firmware-history";
import { GetDeviceMeasurementsUseCase } from "../get-device-measurements/get-device-measurements";
import { GetDevicePayloadStatsUseCase } from "../get-device-payload-stats/get-device-payload-stats";
import { GetDeviceSessionsUseCase } from "../get-device-sessions/get-device-sessions";
import { GetDeviceThroughputUseCase } from "../get-device-throughput/get-device-throughput";

/** Combines monitoring sections for the device and the experiments the caller can read. */
@Injectable()
export class GetDeviceMonitoringUseCase {
  private readonly logger = new Logger(GetDeviceMonitoringUseCase.name);

  // The edge closes the request at 60 s. Leave time to send the completed panels.
  private static readonly POWER_DEADLINE_MS = 55_000;

  constructor(
    private readonly dataSource: DeviceDataSourceService,
    private readonly deviceRepository: IotDeviceRepository,
    private readonly readableExperiments: ReadableDeviceExperimentsService,
    private readonly getDeviceSessions: GetDeviceSessionsUseCase,
    private readonly getDeviceThroughput: GetDeviceThroughputUseCase,
    private readonly getDeviceBattery: GetDeviceBatteryUseCase,
    private readonly getDevicePayloadStats: GetDevicePayloadStatsUseCase,
    private readonly getDeviceMeasurements: GetDeviceMeasurementsUseCase,
    private readonly getDeviceFirmwareHistory: GetDeviceFirmwareHistoryUseCase,
    @Inject(IOT_DATABRICKS_PORT) private readonly databricks: DatabricksPort,
  ) {}

  async execute(
    deviceId: string,
    from: string,
    to: string,
    bucket: MonitoringBucket,
    userId: string,
    source: DeviceDataSource,
    startedAt = performance.now(),
  ): Promise<Result<DeviceMonitoring>> {
    this.logger.log({
      msg: "Getting device monitoring data",
      operation: "getDeviceMonitoring",
      deviceId,
      userId,
      bucket,
      source,
    });

    const deviceResult = await this.deviceRepository.findById(deviceId);
    if (deviceResult.isFailure()) {
      return failure(deviceResult.error);
    }
    if (!deviceResult.value) {
      return failure(AppError.notFound(`IotDevice with ID ${deviceId} not found`));
    }
    const thingName = deviceResult.value.thingName;

    let warehouseClaims: Promise<Result<string[]>> | undefined;
    const readableWarehouseExperiments = () =>
      (warehouseClaims ??= this.readableExperiments.list(thingName, userId, "warehouse", {
        from,
        to,
      }));

    const core = this.dataSource.readFrom(source, async (readSource) => {
      const experiments = await (readSource === "warehouse"
        ? readableWarehouseExperiments()
        : this.readableExperiments.list(thingName, userId, readSource, { from, to }));
      if (experiments.isFailure()) {
        return failure(experiments.error);
      }
      return this.monitoring(thingName, from, to, bucket, experiments.value, readSource);
    });

    const deadlineAt = startedAt + GetDeviceMonitoringUseCase.POWER_DEADLINE_MS;
    const remainingMs = deadlineAt - performance.now();
    if (deviceResult.value.deviceType !== "ambyte" || remainingMs <= 0) {
      return core;
    }

    const deadline = new AbortController();
    const timeout = AppError.timeout("Power telemetry exceeded the monitoring deadline");
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const power = Promise.race([
        readableWarehouseExperiments()
          .then((experiments) => {
            if (deadline.signal.aborted) {
              return failure(timeout);
            }
            if (experiments.isFailure()) {
              return failure(experiments.error);
            }
            return this.databricks.getDevicePower(
              thingName,
              experiments.value,
              from,
              to,
              deadlineAt,
            );
          })
          .catch((error: unknown) =>
            failure(AppError.internal("Power telemetry lookup failed", undefined, error)),
          ),
        new Promise<Result<DevicePower>>((resolve) => {
          timer = setTimeout(() => {
            deadline.abort();
            resolve(failure(timeout));
          }, remainingMs);
        }),
      ]);

      const monitoring = await core;
      if (monitoring.isFailure()) {
        return monitoring;
      }

      const powerResult = await power;
      if (powerResult.isFailure()) {
        this.logger.warn({
          msg: "Power telemetry unavailable for monitoring",
          operation: "getDeviceMonitoring",
          deviceId,
          errorCode: powerResult.error.code,
        });
        return monitoring;
      }
      return success({ ...monitoring.value, power: powerResult.value });
    } finally {
      clearTimeout(timer);
      deadline.abort();
    }
  }

  private async monitoring(
    thingName: string,
    from: string,
    to: string,
    bucket: MonitoringBucket,
    experimentIds: string[],
    source: DeviceDataSource,
  ): Promise<Result<DeviceMonitoring>> {
    const sections = await this.dataSource.allOrNonStoreFailure([
      this.getDeviceSessions.execute(thingName, from, to, source),
      this.getDeviceThroughput.execute(thingName, experimentIds, from, to, bucket, source),
      this.getDeviceBattery.execute(thingName, experimentIds, from, to, bucket, source),
      this.getDevicePayloadStats.execute(thingName, experimentIds, from, to, source),
      this.getDeviceMeasurements.execute(thingName, experimentIds, from, to, source),
      this.getDeviceFirmwareHistory.execute(thingName, experimentIds, from, to, bucket, source),
    ]);
    if (sections instanceof AppError) {
      return failure(sections);
    }

    const [
      sessionsResult,
      throughputResult,
      batteryResult,
      payloadResult,
      measurementsResult,
      firmwareResult,
    ] = sections;
    if (sessionsResult.isFailure()) {
      return failure(sessionsResult.error);
    }
    if (throughputResult.isFailure()) {
      return failure(throughputResult.error);
    }
    if (batteryResult.isFailure()) {
      return failure(batteryResult.error);
    }
    if (payloadResult.isFailure()) {
      return failure(payloadResult.error);
    }
    if (measurementsResult.isFailure()) {
      return failure(measurementsResult.error);
    }
    if (firmwareResult.isFailure()) {
      return failure(firmwareResult.error);
    }

    return success({
      bucket,
      ...sessionsResult.value,
      throughput: throughputResult.value,
      battery: batteryResult.value,
      payload: payloadResult.value,
      firmwareHistory: firmwareResult.value,
      recentMeasurements: measurementsResult.value,
    });
  }
}
