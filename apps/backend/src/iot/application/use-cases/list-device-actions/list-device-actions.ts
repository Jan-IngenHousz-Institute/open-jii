import { Injectable } from "@nestjs/common";

import { Result } from "../../../../common/utils/fp-utils";
import type {
  DeviceActionDto,
  DeviceActionPageQuery,
} from "../../../core/models/iot-device-action.model";
import { IotDeviceActionRepository } from "../../../core/repositories/iot-device-action.repository";

@Injectable()
export class ListDeviceActionsUseCase {
  constructor(private readonly actionRepository: IotDeviceActionRepository) {}

  execute(
    deviceId: string,
    query: DeviceActionPageQuery,
  ): Promise<Result<{ items: DeviceActionDto[]; totalCount: number }>> {
    return this.actionRepository.findPage(deviceId, query);
  }
}
