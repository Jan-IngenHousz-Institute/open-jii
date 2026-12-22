import { Injectable, Logger } from "@nestjs/common";

import type { StartDeviceCredentialsWriteBody } from "@repo/api/domains/iot/device-action/iot-device-action.schema";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { AppError, Result, failure } from "../../../../common/utils/fp-utils";
import type { CredentialsActionDto } from "../../../core/models/iot-device-action.model";
import { IotDeviceActionRepository } from "../../../core/repositories/iot-device-action.repository";

/**
 * A retry writes the settings image the page still holds, so it issues nothing. Its row copies
 * what the earlier write of that image carried, which only an Ambyte's issue starts.
 */
@Injectable()
export class StartDeviceCredentialsWriteUseCase {
  private readonly logger = new Logger(StartDeviceCredentialsWriteUseCase.name);

  constructor(private readonly actionRepository: IotDeviceActionRepository) {}

  async execute(
    body: StartDeviceCredentialsWriteBody,
    userId: string,
  ): Promise<Result<CredentialsActionDto>> {
    this.logger.log({
      msg: "Starting a credentials write at the bench",
      operation: "startDeviceCredentialsWrite",
      deviceId: body.deviceId,
      retriedWriteId: body.retriedWriteId,
      userId,
    });

    const retriedResult = await this.actionRepository.findCredentialsWrite(
      body.deviceId,
      body.retriedWriteId,
    );
    if (retriedResult.isFailure()) {
      return failure(retriedResult.error);
    }

    const retried = retriedResult.value;
    if (!retried) {
      return failure(
        AppError.notFound(
          `The device has no credentials write with ID ${body.retriedWriteId}`,
          ErrorCodes.IOT_DEVICE_CREDENTIALS_WRITE_NOT_FOUND,
        ),
      );
    }

    return this.actionRepository.startCredentialsWrite({
      deviceId: body.deviceId,
      performedBy: userId,
      written: retried.written,
    });
  }
}
