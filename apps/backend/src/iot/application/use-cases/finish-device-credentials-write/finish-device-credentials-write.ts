import { Injectable, Logger } from "@nestjs/common";
import { StatusCodes } from "http-status-codes";

import type { FinishDeviceCredentialsWriteBody } from "@repo/api/domains/iot/device-action/iot-device-action.schema";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { AppError, Result, failure, success } from "../../../../common/utils/fp-utils";
import { zCredentialsWrite } from "../../../core/models/iot-device-action.model";
import type { CredentialsActionDto } from "../../../core/models/iot-device-action.model";
import { IotDeviceActionRepository } from "../../../core/repositories/iot-device-action.repository";

@Injectable()
export class FinishDeviceCredentialsWriteUseCase {
  private readonly logger = new Logger(FinishDeviceCredentialsWriteUseCase.name);

  constructor(private readonly actionRepository: IotDeviceActionRepository) {}

  async execute(
    body: FinishDeviceCredentialsWriteBody,
    userId: string,
  ): Promise<Result<CredentialsActionDto>> {
    this.logger.log({
      msg: "Finishing a credentials write at the bench",
      operation: "finishDeviceCredentialsWrite",
      deviceId: body.deviceId,
      writeId: body.writeId,
      outcome: body.outcome,
      userId,
    });

    const writeResult = await this.actionRepository.findCredentialsWrite(
      body.deviceId,
      body.writeId,
    );
    if (writeResult.isFailure()) {
      return failure(writeResult.error);
    }
    if (!writeResult.value) {
      return failure(
        AppError.notFound(
          `The device has no credentials write with ID ${body.writeId}`,
          ErrorCodes.IOT_DEVICE_CREDENTIALS_WRITE_NOT_FOUND,
        ),
      );
    }

    const finishResult = await this.actionRepository.finish(
      body.writeId,
      {
        outcome: body.outcome,
        failure: body.failure ?? null,
      },
      zCredentialsWrite,
    );
    if (finishResult.isFailure()) {
      return failure(finishResult.error);
    }
    if (!finishResult.value) {
      return failure(
        AppError.reason(
          "This credentials write already has its result",
          "CREDENTIALS_WRITE_ALREADY_FINISHED",
          {},
          StatusCodes.CONFLICT,
        ),
      );
    }

    return success(finishResult.value);
  }
}
