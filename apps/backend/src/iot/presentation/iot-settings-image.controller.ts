import { Controller, Logger, UseGuards } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { Implement } from "@orpc/nest";
import { implement } from "@orpc/server";
import { Session } from "@thallesp/nestjs-better-auth";
import type { UserSession } from "@thallesp/nestjs-better-auth";

import { DEVICE_ACTION_ACCESS } from "@repo/api/domains/iot/device-actions";
import { iotContract } from "@repo/api/domains/iot/iot.contract";

import { CanAccess } from "../../authorization/can-access.decorator";
import { SignedInUserThrottlerGuard } from "../../common/guards/signed-in-user-throttler.guard";
import { throwOrpcFailure } from "../../common/utils/orpc-fp";
import { IssueIotSettingsImageUseCase } from "../application/use-cases/issue-iot-settings-image/issue-iot-settings-image";

/**
 * The bench flash's one route, apart from the device controller for its per-user limit: each
 * call issues or rotates a certificate, so a loop at the bench must not churn AWS.
 */
@Controller()
@UseGuards(SignedInUserThrottlerGuard)
@Throttle({ default: { limit: 10, ttl: 60_000 } })
export class IotSettingsImageController {
  private readonly logger = new Logger(IotSettingsImageController.name);

  constructor(private readonly issueIotSettingsImageUseCase: IssueIotSettingsImageUseCase) {}

  @CanAccess({
    resource: "device",
    action: DEVICE_ACTION_ACCESS.flashAtBench.access,
    param: "deviceId",
  })
  @Implement(iotContract.issueIotSettingsImage)
  issueIotSettingsImage(@Session() session: UserSession) {
    return implement(iotContract.issueIotSettingsImage).handler(async ({ input }) => {
      const { deviceId, ...body } = input;
      const result = await this.issueIotSettingsImageUseCase.execute(
        deviceId,
        body,
        session.user.id,
      );

      if (result.isSuccess()) {
        return result.value;
      }

      return throwOrpcFailure(result, this.logger, "issueIotSettingsImage");
    });
  }
}
