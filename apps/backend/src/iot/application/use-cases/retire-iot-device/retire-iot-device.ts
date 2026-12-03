import { Injectable, Logger } from "@nestjs/common";

import { Result, failure, success } from "../../../../common/utils/fp-utils";
import { ExperimentDataOutboxWorker } from "../../../../experiments/application/services/experiment-data-outbox.worker";
import { ExperimentDataOutboxRepository } from "../../../../experiments/core/repositories/experiment-data-outbox.repository";
import { IotDeviceDto } from "../../../core/models/iot-device.model";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository.ts";
import { DeviceThingService } from "../../services/device-thing.ts";

/**
 * Takes a device out of service without deleting it: its broker access is cut
 * (certificate revoked, every principal detached) and the row keeps its
 * bindings and history so lineage and monitoring still explain what it did.
 */
@Injectable()
export class RetireIotDeviceUseCase {
  private readonly logger = new Logger(RetireIotDeviceUseCase.name);

  constructor(
    private readonly things: DeviceThingService,
    private readonly deviceRepository: IotDeviceRepository,
    private readonly outboxRepository: ExperimentDataOutboxRepository,
    private readonly outboxWorker: ExperimentDataOutboxWorker,
  ) {}

  async execute(deviceId: string, userId: string): Promise<Result<IotDeviceDto>> {
    this.logger.log({ msg: "Retiring device", operation: "retireIotDevice", deviceId, userId });

    const claimed = await this.things.claim(deviceId, "retiring");
    if (claimed.isFailure()) return failure(claimed.error);

    const claim = claimed.value;
    const lifecycle =
      claim.device.thingLifecycle === "provisioning" ? "attempted" : claim.device.thingLifecycle;
    const cleaned = await this.things.cleanUp(claim, false);
    if (cleaned.isFailure()) {
      await this.things.release(claim, lifecycle);
      return failure(cleaned.error);
    }

    const updateResult = await this.deviceRepository.transaction(async (tx) => {
      const updated = await this.deviceRepository.finishThingOperation(tx, claim, {
        status: "retired",
        thingArn: cleaned.value ? claim.device.thingArn : null,
        certificateId: null,
        certificateArn: null,
        thingLifecycle: lifecycle,
      });
      await this.outboxRepository.owe(tx, [
        { recordType: "device", recordId: deviceId, experimentId: null },
      ]);
      return updated;
    });
    if (updateResult.isFailure()) {
      await this.things.release(claim, lifecycle);
      return failure(updateResult.error);
    }

    this.outboxWorker.nudge();
    return success(updateResult.value);
  }
}
