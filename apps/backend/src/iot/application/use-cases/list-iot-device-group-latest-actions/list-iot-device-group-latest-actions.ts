import { Injectable } from "@nestjs/common";

import { Result } from "../../../../common/utils/fp-utils";
import type { LatestDeviceActionDto } from "../../../core/models/iot-device-action.model";
import { IotDeviceActionRepository } from "../../../core/repositories/iot-device-action.repository";

@Injectable()
export class ListIotDeviceGroupLatestActionsUseCase {
  constructor(private readonly actionRepository: IotDeviceActionRepository) {}

  execute(groupId: string, userId: string): Promise<Result<LatestDeviceActionDto[]>> {
    return this.actionRepository.findLatestOfGroup(groupId, userId);
  }
}
