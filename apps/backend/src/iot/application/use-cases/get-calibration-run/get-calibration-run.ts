import { Injectable } from "@nestjs/common";

import { DEVICE_ACTION_ACCESS } from "@repo/api/domains/iot/device-actions";

import { AuthorizationService } from "../../../../authorization/authorization.service";
import { Result, failure, success, AppError } from "../../../../common/utils/fp-utils";
import type { CalibrationRunDetailDto } from "../../../core/models/iot-calibration.model";
import { IotCalibrationRunRepository } from "../../../core/repositories/iot-calibration-run.repository";
import { RunDeclaredInstruments } from "../../services/run-declared-instruments";

// Run routes carry the run id, not the device id, so device authorization happens here.
@Injectable()
export class GetCalibrationRunUseCase {
  constructor(
    private readonly runRepository: IotCalibrationRunRepository,
    private readonly authz: AuthorizationService,
    private readonly declaredInstruments: RunDeclaredInstruments,
  ) {}

  async execute(runId: string, userId: string): Promise<Result<CalibrationRunDetailDto>> {
    const run = await this.runRepository.findDetailById(runId);
    if (run.isFailure()) {
      return failure(run.error);
    }
    if (!run.value) {
      return failure(AppError.notFound("Calibration run not found"));
    }

    const decision = await this.authz.can(userId, {
      resourceType: "device",
      resourceId: run.value.deviceId,
      action: DEVICE_ACTION_ACCESS.viewCalibrationHistory.access,
    });
    if (!decision.allow) {
      return failure(AppError.forbidden("You do not have access to this device"));
    }

    const described = await this.declaredInstruments.describe([run.value]);
    if (described.isFailure()) {
      return failure(described.error);
    }
    return success(described.value[0]);
  }
}
