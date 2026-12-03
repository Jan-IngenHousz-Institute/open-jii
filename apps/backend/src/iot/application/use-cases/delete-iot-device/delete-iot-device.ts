import { Inject, Injectable, Logger } from "@nestjs/common";

import type { Transaction } from "@repo/database";

import { AppError, Result, failure, success } from "../../../../common/utils/fp-utils";
import { ExperimentDataOutboxWorker } from "../../../../experiments/application/services/experiment-data-outbox.worker";
import { ExperimentDataOutboxRepository } from "../../../../experiments/core/repositories/experiment-data-outbox.repository";
import { ResourceDeletedNotifier } from "../../../../notifications/application/services/resource-deleted-notifier";
import { SharingRepository } from "../../../../sharing/core/repositories/sharing.repository";
import type { IotDeviceDto } from "../../../core/models/iot-device.model.ts";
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

    const claimed = await this.deviceRepository.transaction(async (tx) => {
      const device = await this.deviceRepository.findByIdForUpdate(tx, deviceId);
      if (!device) {
        throw AppError.notFound(`IotDevice with ID ${deviceId} not found`);
      }
      if (!device.thingArn && !device.thingLifecycle && !device.certificateId) {
        return { deleted: await this.deleteRow(tx, device.id) };
      }

      await this.deviceRepository.claimThingOperation(tx, device, "deleting");
      return { device };
    });
    if (claimed.isFailure()) {
      return failure(claimed.error);
    }

    const { deleted, device } = claimed.value;
    const deleteResult = device ? await this.deleteClaimedDevice(device) : success(deleted);
    if (deleteResult.isFailure()) {
      const released = await this.deviceRepository.releaseThingOperation(deviceId, "deleting");
      if (released.isFailure()) {
        this.logger.error({
          msg: "Could not release the AWS Thing deletion claim",
          deviceId,
          error: released.error,
        });
      }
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

  private async deleteClaimedDevice(device: IotDeviceDto): Promise<Result<IotDeviceDto[]>> {
    if (device.certificateId) {
      const revoked = await this.awsPort.setCertificateStatus(device.certificateId, "REVOKED");
      if (revoked.isFailure()) {
        return failure(revoked.error);
      }
    }

    if (device.thingArn || device.thingLifecycle) {
      const cleanup = await this.deleteThing(device.thingName);
      if (cleanup.isFailure()) {
        return failure(cleanup.error);
      }
    }

    return this.deviceRepository.transaction((tx) => this.deleteRow(tx, device.id));
  }

  private async deleteRow(tx: Transaction, deviceId: string): Promise<IotDeviceDto[]> {
    const deleted = await this.deviceRepository.delete(tx, deviceId);
    if (deleted.length > 0) {
      await this.outboxRepository.owe(tx, [
        { recordType: "device", recordId: deviceId, experimentId: null },
      ]);
    }
    return deleted;
  }

  // DeleteThing fails while ANY principal is attached: certificates on X.509
  // devices, Cognito identities on mobile devices. Detach whatever is there.
  private async deleteThing(thingName: string): Promise<Result<void>> {
    const principalsResult = await this.awsPort.listThingPrincipals(thingName);
    if (principalsResult.isFailure() && principalsResult.error.statusCode !== 404) {
      return failure(principalsResult.error);
    }
    const principals = principalsResult.isSuccess() ? principalsResult.value : [];
    for (const principal of principals) {
      const detachResult = await this.awsPort.detachThingPrincipal(thingName, principal);
      if (detachResult.isFailure()) {
        return failure(detachResult.error);
      }
    }
    const deleted = await this.awsPort.deleteThing(thingName);
    return deleted.isFailure() && deleted.error.statusCode === 404 ? success(undefined) : deleted;
  }
}
