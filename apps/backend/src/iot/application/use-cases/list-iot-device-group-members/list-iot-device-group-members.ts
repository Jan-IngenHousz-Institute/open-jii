import { Inject, Injectable, Logger } from "@nestjs/common";

import { Result, failure, success } from "../../../../common/utils/fp-utils";
import { IotDeviceGroupMemberConnectivityDto } from "../../../core/models/iot-device-group.model";
import { AWS_PORT } from "../../../core/ports/aws.port";
import type { AwsPort, ThingConnectivity } from "../../../core/ports/aws.port";
import { ExperimentDeviceRepository } from "../../../core/repositories/experiment-device.repository";
import { IotDeviceActionRepository } from "../../../core/repositories/iot-device-action.repository";
import { IotDeviceGroupRepository } from "../../../core/repositories/iot-device-group.repository";

@Injectable()
export class ListIotDeviceGroupMembersUseCase {
  private readonly logger = new Logger(ListIotDeviceGroupMembersUseCase.name);

  constructor(
    @Inject(AWS_PORT)
    private readonly awsPort: AwsPort,
    private readonly groupRepository: IotDeviceGroupRepository,
    private readonly experimentDeviceRepository: ExperimentDeviceRepository,
    private readonly actionRepository: IotDeviceActionRepository,
  ) {}

  async execute(groupId: string): Promise<Result<IotDeviceGroupMemberConnectivityDto[]>> {
    const membersResult = await this.groupRepository.listMembers(groupId);
    if (membersResult.isFailure()) {
      return membersResult;
    }

    const members = membersResult.value;
    const deviceIds = members.map((member) => member.deviceId);
    const bindingsResult = await this.experimentDeviceRepository.countByDevices(deviceIds);
    if (bindingsResult.isFailure()) {
      return failure(bindingsResult.error);
    }
    const bindings = bindingsResult.value;

    const notOnUnitResult = await this.actionRepository.findCredentialsNotOnUnit(deviceIds);
    if (notOnUnitResult.isFailure()) {
      return failure(notOnUnitResult.error);
    }
    const notOnUnit = notOnUnitResult.value;

    const connectivity = await this.lookupConnectivity(members.map((member) => member.thingName));

    return success(
      members.map(({ thingName, ...member }) => ({
        ...member,
        boundExperimentCount: bindings.get(member.deviceId) ?? 0,
        credentialsNotOnUnit: notOnUnit.has(member.deviceId),
        connected: connectivity?.get(thingName)?.connected ?? null,
        lastSeenAt: connectivity?.get(thingName)?.lastSeenAt ?? null,
      })),
    );
  }

  // Connectivity is an enrichment, never a gate: a fleet-index failure degrades
  // every row to unknown instead of failing the roster.
  private async lookupConnectivity(
    thingNames: string[],
  ): Promise<Map<string, ThingConnectivity> | null> {
    if (thingNames.length === 0) {
      return null;
    }

    const result = await this.awsPort.searchThingsConnectivity(thingNames);
    if (result.isFailure()) {
      this.logger.warn({
        msg: "Fleet-index connectivity lookup failed; members render as unknown",
        operation: "listIotDeviceGroupMembers",
        errorCode: result.error.code,
      });
      return null;
    }

    return result.value;
  }
}
