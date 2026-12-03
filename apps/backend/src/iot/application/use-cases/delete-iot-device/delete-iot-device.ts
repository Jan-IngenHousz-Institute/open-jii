import { Injectable, Logger } from "@nestjs/common";

import type { Transaction } from "@repo/database";

import { Result, failure, success } from "../../../../common/utils/fp-utils";
import { ExperimentDataOutboxWorker } from "../../../../experiments/application/services/experiment-data-outbox.worker";
import { ExperimentDataOutboxRepository } from "../../../../experiments/core/repositories/experiment-data-outbox.repository";
import { ResourceDeletedNotifier } from "../../../../notifications/application/services/resource-deleted-notifier";
import { SharingRepository } from "../../../../sharing/core/repositories/sharing.repository";
import type { IotDeviceDto } from "../../../core/models/iot-device.model.ts";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository.ts";
import type { ThingClaim } from "../../../core/repositories/iot-device.repository.ts";
import { DeviceThingService } from "../../services/device-thing.ts";

@Injectable()
export class DeleteIotDeviceUseCase {
  private readonly logger = new Logger(DeleteIotDeviceUseCase.name);

  constructor(
    private readonly things: DeviceThingService,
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

    const claimed = await this.things.claim(deviceId, "deleting");
    if (claimed.isFailure()) return failure(claimed.error);

    const claim = claimed.value;
    const cleaned = await this.things.cleanUp(claim, true);
    if (cleaned.isFailure()) {
      await this.things.release(claim, "delete_pending");
      return failure(cleaned.error);
    }

    const deleteResult = await this.deviceRepository.transaction((tx) => this.deleteRow(tx, claim));
    if (deleteResult.isFailure()) {
      await this.things.release(claim, "delete_pending");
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

  private async deleteRow(tx: Transaction, claim: ThingClaim): Promise<IotDeviceDto[]> {
    const deviceId = claim.device.id;
    const deleted = await this.deviceRepository.delete(tx, deviceId, claim);
    if (deleted.length > 0) {
      await this.outboxRepository.owe(tx, [
        { recordType: "device", recordId: deviceId, experimentId: null },
      ]);
    }
    return deleted;
  }
}
