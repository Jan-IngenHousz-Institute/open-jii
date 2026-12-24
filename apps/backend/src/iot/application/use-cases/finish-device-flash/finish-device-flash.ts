import { Injectable, Logger } from "@nestjs/common";
import { StatusCodes } from "http-status-codes";

import type { FinishDeviceFlashBody } from "@repo/api/domains/iot/device-action/iot-device-action.schema";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { AppError, Result, failure, success } from "../../../../common/utils/fp-utils";
import { zFlashWrite } from "../../../core/models/iot-device-action.model";
import type { FlashActionDto } from "../../../core/models/iot-device-action.model";
import { IotDeviceActionRepository } from "../../../core/repositories/iot-device-action.repository";

@Injectable()
export class FinishDeviceFlashUseCase {
  private readonly logger = new Logger(FinishDeviceFlashUseCase.name);

  constructor(private readonly actionRepository: IotDeviceActionRepository) {}

  async execute(body: FinishDeviceFlashBody, userId: string): Promise<Result<FlashActionDto>> {
    this.logger.log({
      msg: "Finishing a flash at the bench",
      operation: "finishDeviceFlash",
      deviceId: body.deviceId,
      flashId: body.flashId,
      outcome: body.outcome,
      userId,
    });

    const flashResult = await this.actionRepository.findFlash(body.deviceId, body.flashId);
    if (flashResult.isFailure()) {
      return failure(flashResult.error);
    }
    if (!flashResult.value) {
      return failure(
        AppError.notFound(
          `The device has no flash with ID ${body.flashId}`,
          ErrorCodes.IOT_DEVICE_FLASH_NOT_FOUND,
        ),
      );
    }

    const finishResult = await this.actionRepository.finish(
      body.flashId,
      {
        outcome: body.outcome,
        failure: body.failure ?? null,
      },
      zFlashWrite,
    );
    if (finishResult.isFailure()) {
      return failure(finishResult.error);
    }
    if (!finishResult.value) {
      return failure(
        AppError.reason(
          "This flash already has its result",
          "FLASH_ALREADY_FINISHED",
          {},
          StatusCodes.CONFLICT,
        ),
      );
    }

    return success(finishResult.value);
  }
}
