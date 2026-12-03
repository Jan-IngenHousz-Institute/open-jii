import { Inject, Injectable, Logger } from "@nestjs/common";

import { AppError, Result, failure, success } from "../../../../common/utils/fp-utils";
import { ExperimentDataOutboxWorker } from "../../../../experiments/application/services/experiment-data-outbox.worker";
import { ExperimentDataOutboxRepository } from "../../../../experiments/core/repositories/experiment-data-outbox.repository";
import { ResourceDeletedNotifier } from "../../../../notifications/application/services/resource-deleted-notifier";
import { SharingRepository } from "../../../../sharing/core/repositories/sharing.repository";
import { AWS_PORT } from "../../../core/ports/aws.port";
import type { AwsPort } from "../../../core/ports/aws.port";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";

@Injectable()
export class DeleteIotDeviceUseCase {
  private readonly logger = new Logger(DeleteIotDeviceUseCase.name);

  constructor(
    @Inject(AWS_PORT)
    private readonly awsPort: AwsPort,
    private readonly deviceRepository: IotDeviceRepository,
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

    const members = await this.sharingRepository.listMemberIds("device", deviceId);
    const name = await this.sharingRepository.findResourceName("device", deviceId);

    const deleteResult = await this.deviceRepository.transaction(async (tx) => {
      const device = await this.deviceRepository.findByIdForUpdate(tx, deviceId);
      if (!device) {
        throw AppError.notFound(`IotDevice with ID ${deviceId} not found`);
      }

      // A live cert must not survive a deleted device.
      if (device.certificateId) {
        const revokeResult = await this.awsPort.setCertificateStatus(
          device.certificateId,
          "REVOKED",
        );
        if (revokeResult.isFailure()) {
          throw revokeResult.error;
        }
      }

      // Devices registered by connection can be deleted offline until first provisioning.
      if (device.thingArn) {
        const cleanup = await this.deleteThing(device.thingName);
        if (cleanup.isFailure()) {
          throw cleanup.error;
        }
      }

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

  // DeleteThing fails while ANY principal is attached: certificates on X.509
  // devices, Cognito identities on mobile devices. Detach whatever is there.
  private async deleteThing(thingName: string): Promise<Result<void>> {
    const principalsResult = await this.awsPort.listThingPrincipals(thingName);
    if (principalsResult.isFailure()) {
      return failure(principalsResult.error);
    }
    for (const principal of principalsResult.value) {
      const detachResult = await this.awsPort.detachThingPrincipal(thingName, principal);
      if (detachResult.isFailure()) {
        return failure(detachResult.error);
      }
    }
    return this.awsPort.deleteThing(thingName);
  }
}
