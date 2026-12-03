import { Inject, Injectable, Logger } from "@nestjs/common";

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

/**
 * Orchestrates the monitoring dashboard response: resolves the device and the
 * experiments the caller can read once, then runs the single-responsibility
 * queries in parallel.
 */
@Injectable()
export class GetDeviceMonitoringUseCase {
  private readonly logger = new Logger(GetDeviceMonitoringUseCase.name);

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

    const result = await this.dataSource.readFrom(source, (readSource) =>
      this.monitoring(thingName, from, to, bucket, userId, readSource),
    );
    if (result.isFailure()) {
      return failure(result.error);
    }

    const { monitoring, experimentIds } = result.value;
    if (deviceResult.value.deviceType !== "ambyte") {
      return success(monitoring);
    }

    // The warehouse can find the newest power frame across the full range.
    const power = await this.databricks.getDevicePower(thingName, experimentIds, from, to);
    if (power.isFailure()) {
      this.logger.warn({
        msg: "Power telemetry lookup failed; monitoring renders power as unavailable",
        operation: "getDeviceMonitoring",
        deviceId,
        errorCode: power.error.code,
      });
      return success(monitoring);
    }
    return success({ ...monitoring, power: power.value });
  }

  private async monitoring(
    thingName: string,
    from: string,
    to: string,
    bucket: MonitoringBucket,
    userId: string,
    source: DeviceDataSource,
  ): Promise<Result<{ monitoring: DeviceMonitoring; experimentIds: string[] }>> {
    const experimentsResult = await this.readableExperiments.list(thingName, userId, source, {
      from,
      to,
    });
    if (experimentsResult.isFailure()) {
      return failure(experimentsResult.error);
    }
    const experimentIds = experimentsResult.value;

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
      experimentIds,
      monitoring: {
        bucket,
        ...sessionsResult.value,
        throughput: throughputResult.value,
        battery: batteryResult.value,
        payload: payloadResult.value,
        firmwareHistory: firmwareResult.value,
        recentMeasurements: measurementsResult.value,
      },
    });
  }
}
