import { Inject, Injectable, Logger } from "@nestjs/common";
import { StatusCodes } from "http-status-codes";

import { AppError, Result, failure, success } from "../../../../common/utils/fp-utils";
import { ExperimentDataOutboxWorker } from "../../../../experiments/application/services/experiment-data-outbox.worker";
import { ExperimentDataOutboxRepository } from "../../../../experiments/core/repositories/experiment-data-outbox.repository";
import { ResourceDeletedNotifier } from "../../../../notifications/application/services/resource-deleted-notifier";
import { SharingRepository } from "../../../../sharing/core/repositories/sharing.repository";
import type { IotDeviceDto } from "../../../core/models/iot-device.model";
import { AWS_PORT } from "../../../core/ports/aws.port";
import type { AwsPort } from "../../../core/ports/aws.port";
import { IotCalibrationRunRepository } from "../../../core/repositories/iot-calibration-run.repository";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";

@Injectable()
export class DeleteIotDeviceUseCase {
  private readonly logger = new Logger(DeleteIotDeviceUseCase.name);

  constructor(
    @Inject(AWS_PORT)
    private readonly awsPort: AwsPort,
    private readonly deviceRepository: IotDeviceRepository,
    private readonly calibrationRunRepository: IotCalibrationRunRepository,
    private readonly sharingRepository: SharingRepository,
    private readonly deletionNotifier: ResourceDeletedNotifier,
    private readonly outboxRepository: ExperimentDataOutboxRepository,
    private readonly outboxWorker: ExperimentDataOutboxWorker,
  ) {}

  async execute(deviceId: string, userId: string): Promise<Result<void>> {
    this.logger.log({
      msg: "Deleting device",
      operation: "deleteIotDevice",
      deviceId,
      userId,
    });

    const deviceResult = await this.deviceRepository.findById(deviceId);
    if (deviceResult.isFailure()) {
      return failure(deviceResult.error);
    }
    const device = deviceResult.value;
    if (!device) {
      return failure(AppError.notFound(`IotDevice with ID ${deviceId} not found`));
    }

    // Runs and applied calibrations cascade with the device, so this refusal comes before
    // anything in the cloud is revoked.
    const runCount = await this.calibrationRunRepository.countByDevice(deviceId);
    if (runCount.isFailure()) {
      return failure(runCount.error);
    }
    if (runCount.value > 0) {
      return failure(
        AppError.reason(
          "A device with recorded calibration runs cannot be deleted. Retire it instead.",
          "DEVICE_HAS_CALIBRATION_RUNS",
          { runCount: runCount.value },
          StatusCodes.CONFLICT,
        ),
      );
    }

    const hasThing = device.thingArn !== null;
    if (hasThing) {
      const teardown = await this.deleteThing(device);
      if (teardown.isFailure()) {
        return teardown;
      }
    }

    const members = await this.sharingRepository.listMemberIds("device", deviceId);
    const name = await this.sharingRepository.findResourceName("device", deviceId);

    const deleteResult = await this.deviceRepository.transaction(async (tx) => {
      const deleted = await this.deviceRepository.delete(tx, deviceId);
      if (deleted.length > 0) {
        await this.outboxRepository.owe(tx, [
          { recordType: "device", recordId: deviceId, experimentId: null },
        ]);
      }
      return deleted;
    });
    if (deleteResult.isFailure()) {
      return failure(deleteResult.error);
    }

    if (deleteResult.value.length > 0) {
      this.outboxWorker.nudge();
      await this.deletionNotifier.notify({
        operation: "deleteIotDevice",
        actorId: userId,
        resource: { type: "device", id: deviceId },
        name: name,
        members,
      });
    }

    return success(undefined);
  }

  private async deleteThing(device: IotDeviceDto): Promise<Result<void>> {
    // A live cert must not survive a deleted device.
    if (device.certificateId) {
      const revokeResult = await this.awsPort.setCertificateStatus(device.certificateId, "REVOKED");
      if (revokeResult.isFailure()) {
        return failure(revokeResult.error);
      }
    }

    // DeleteThing fails while ANY principal is attached: certificates on X.509
    // devices, Cognito identities on mobile devices. Detach whatever is there.
    const principalsResult = await this.awsPort.listThingPrincipals(device.thingName);
    if (principalsResult.isFailure()) {
      return failure(principalsResult.error);
    }
    for (const principal of principalsResult.value) {
      const detachResult = await this.awsPort.detachThingPrincipal(device.thingName, principal);
      if (detachResult.isFailure()) {
        return failure(detachResult.error);
      }
    }

    return this.awsPort.deleteThing(device.thingName);
  }
}
