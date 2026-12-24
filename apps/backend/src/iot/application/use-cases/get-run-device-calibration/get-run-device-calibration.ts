import { Injectable } from "@nestjs/common";

import { DEVICE_ACTION_ACCESS } from "@repo/api/domains/iot/device-actions";

import { AuthorizationService } from "../../../../authorization/authorization.service";
import { Result, failure, AppError } from "../../../../common/utils/fp-utils";
import type { DeviceCalibrationDto } from "../../../core/models/iot-calibration.model";
import { IotCalibrationRunRepository } from "../../../core/repositories/iot-calibration-run.repository";

// Run routes carry the run id, not the device id, so device authorization happens here.
@Injectable()
export class GetRunDeviceCalibrationUseCase {
  constructor(
    private readonly runRepository: IotCalibrationRunRepository,
    private readonly authz: AuthorizationService,
  ) {}

  async execute(runId: string, userId: string): Promise<Result<DeviceCalibrationDto | null>> {
    const deviceId = await this.runRepository.findDeviceIdByRun(runId);
    if (deviceId.isFailure()) {
      return failure(deviceId.error);
    }
    if (deviceId.value === null) {
      return failure(AppError.notFound("Calibration run not found"));
    }

    const decision = await this.authz.can(userId, {
      resourceType: "device",
      resourceId: deviceId.value,
      action: DEVICE_ACTION_ACCESS.viewCalibrationHistory.access,
    });
    if (!decision.allow) {
      return failure(AppError.forbidden("You do not have access to this device"));
    }

    return this.runRepository.findCalibrationByRun(runId);
  }
}
