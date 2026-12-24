import { Controller, Logger } from "@nestjs/common";
import { Implement } from "@orpc/nest";
import { implement } from "@orpc/server";
import { Session } from "@thallesp/nestjs-better-auth";
import type { UserSession } from "@thallesp/nestjs-better-auth";

import { iotDeviceActionContract } from "@repo/api/domains/iot/device-action/iot-device-action.contract";
import { DEVICE_ACTION_ACCESS } from "@repo/api/domains/iot/device-actions";
import { DEFAULT_PAGE_SIZE } from "@repo/api/shared/listing";

import { CanAccess } from "../../authorization/can-access.decorator";
import { formatDates, formatDatesList } from "../../common/utils/date-formatter";
import { throwOrpcFailure } from "../../common/utils/orpc-fp";
import { toPage } from "../../common/utils/pagination";
import { FinishDeviceCredentialsWriteUseCase } from "../application/use-cases/finish-device-credentials-write/finish-device-credentials-write";
import { FinishDeviceFlashUseCase } from "../application/use-cases/finish-device-flash/finish-device-flash";
import { ListDeviceActionsUseCase } from "../application/use-cases/list-device-actions/list-device-actions";
import { StartDeviceCredentialsWriteUseCase } from "../application/use-cases/start-device-credentials-write/start-device-credentials-write";
import { StartDeviceFlashUseCase } from "../application/use-cases/start-device-flash/start-device-flash";

@Controller()
export class IotDeviceActionController {
  private readonly logger = new Logger(IotDeviceActionController.name);

  constructor(
    private readonly startDeviceFlashUseCase: StartDeviceFlashUseCase,
    private readonly finishDeviceFlashUseCase: FinishDeviceFlashUseCase,
    private readonly startDeviceCredentialsWriteUseCase: StartDeviceCredentialsWriteUseCase,
    private readonly finishDeviceCredentialsWriteUseCase: FinishDeviceCredentialsWriteUseCase,
    private readonly listDeviceActionsUseCase: ListDeviceActionsUseCase,
  ) {}

  @CanAccess({
    resource: "device",
    action: DEVICE_ACTION_ACCESS.flashAtBench.access,
    param: "deviceId",
  })
  @Implement(iotDeviceActionContract.startDeviceFlash)
  startDeviceFlash(@Session() session: UserSession) {
    return implement(iotDeviceActionContract.startDeviceFlash).handler(async ({ input }) => {
      const result = await this.startDeviceFlashUseCase.execute(input, session.user.id);

      if (result.isSuccess()) {
        return formatDates(result.value);
      }

      return throwOrpcFailure(result, this.logger, "startDeviceFlash");
    });
  }

  @CanAccess({
    resource: "device",
    action: DEVICE_ACTION_ACCESS.flashAtBench.access,
    param: "deviceId",
  })
  @Implement(iotDeviceActionContract.finishDeviceFlash)
  finishDeviceFlash(@Session() session: UserSession) {
    return implement(iotDeviceActionContract.finishDeviceFlash).handler(async ({ input }) => {
      const result = await this.finishDeviceFlashUseCase.execute(input, session.user.id);

      if (result.isSuccess()) {
        return formatDates(result.value);
      }

      return throwOrpcFailure(result, this.logger, "finishDeviceFlash");
    });
  }

  @CanAccess({
    resource: "device",
    action: DEVICE_ACTION_ACCESS.flashAtBench.access,
    param: "deviceId",
  })
  @Implement(iotDeviceActionContract.startDeviceCredentialsWrite)
  startDeviceCredentialsWrite(@Session() session: UserSession) {
    return implement(iotDeviceActionContract.startDeviceCredentialsWrite).handler(
      async ({ input }) => {
        const result = await this.startDeviceCredentialsWriteUseCase.execute(
          input,
          session.user.id,
        );

        if (result.isSuccess()) {
          return formatDates(result.value);
        }

        return throwOrpcFailure(result, this.logger, "startDeviceCredentialsWrite");
      },
    );
  }

  @CanAccess({
    resource: "device",
    action: DEVICE_ACTION_ACCESS.flashAtBench.access,
    param: "deviceId",
  })
  @Implement(iotDeviceActionContract.finishDeviceCredentialsWrite)
  finishDeviceCredentialsWrite(@Session() session: UserSession) {
    return implement(iotDeviceActionContract.finishDeviceCredentialsWrite).handler(
      async ({ input }) => {
        const result = await this.finishDeviceCredentialsWriteUseCase.execute(
          input,
          session.user.id,
        );

        if (result.isSuccess()) {
          return formatDates(result.value);
        }

        return throwOrpcFailure(result, this.logger, "finishDeviceCredentialsWrite");
      },
    );
  }

  @CanAccess({
    resource: "device",
    action: DEVICE_ACTION_ACCESS.viewFirmwareHistory.access,
    param: "deviceId",
  })
  @Implement(iotDeviceActionContract.listDeviceActions)
  listDeviceActions() {
    return implement(iotDeviceActionContract.listDeviceActions).handler(async ({ input }) => {
      const page = input.page ?? 1;
      const pageSize = input.pageSize ?? DEFAULT_PAGE_SIZE;

      const result = await this.listDeviceActionsUseCase.execute(input.deviceId, {
        kind: input.kind,
        page,
        pageSize,
      });

      if (result.isSuccess()) {
        return toPage(result.value, page, pageSize, formatDatesList);
      }

      return throwOrpcFailure(result, this.logger, "listDeviceActions");
    });
  }
}
