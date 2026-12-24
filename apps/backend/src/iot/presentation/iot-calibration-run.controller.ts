import { Controller, Logger } from "@nestjs/common";
import { Implement } from "@orpc/nest";
import { implement } from "@orpc/server";
import { Session } from "@thallesp/nestjs-better-auth";
import type { UserSession } from "@thallesp/nestjs-better-auth";

import { iotCalibrationContract } from "@repo/api/domains/iot/calibration/iot-calibration.contract";
import { DEVICE_ACTION_ACCESS } from "@repo/api/domains/iot/device-actions";
import { DEFAULT_PAGE_SIZE } from "@repo/api/shared/listing";

import { CanAccess } from "../../authorization/can-access.decorator";
import { formatDates, formatDatesList } from "../../common/utils/date-formatter";
import { throwOrpcFailure } from "../../common/utils/orpc-fp";
import { toPage } from "../../common/utils/pagination";
import { CalibrationFlagService } from "../application/services/calibration-flag.service";
import { ApproveCalibrationRunUseCase } from "../application/use-cases/approve-calibration-run/approve-calibration-run";
import { CreateCalibrationRunUseCase } from "../application/use-cases/create-calibration-run/create-calibration-run";
import { CreateExternalCalibrationRunUseCase } from "../application/use-cases/create-external-calibration-run/create-external-calibration-run";
import { GetActiveDeviceCalibrationUseCase } from "../application/use-cases/get-active-device-calibration/get-active-device-calibration";
import { GetCalibrationDefinitionRunChartUseCase } from "../application/use-cases/get-calibration-definition-run-chart/get-calibration-definition-run-chart";
import { GetCalibrationRunUseCase } from "../application/use-cases/get-calibration-run/get-calibration-run";
import { GetRunDeviceCalibrationUseCase } from "../application/use-cases/get-run-device-calibration/get-run-device-calibration";
import { ListCalibrationDefinitionRunsUseCase } from "../application/use-cases/list-calibration-definition-runs/list-calibration-definition-runs";
import { ListDeviceCalibrationRunsUseCase } from "../application/use-cases/list-device-calibration-runs/list-device-calibration-runs";
import { ListDeviceCalibrationsUseCase } from "../application/use-cases/list-device-calibrations/list-device-calibrations";
import { RejectCalibrationRunUseCase } from "../application/use-cases/reject-calibration-run/reject-calibration-run";
import { ReportDeviceCalibrationWriteUseCase } from "../application/use-cases/report-device-calibration-write/report-device-calibration-write";

@Controller()
export class IotCalibrationRunController {
  private readonly logger = new Logger(IotCalibrationRunController.name);

  constructor(
    private readonly calibrationFlag: CalibrationFlagService,
    private readonly createCalibrationRunUseCase: CreateCalibrationRunUseCase,
    private readonly createExternalCalibrationRunUseCase: CreateExternalCalibrationRunUseCase,
    private readonly listDeviceCalibrationRunsUseCase: ListDeviceCalibrationRunsUseCase,
    private readonly listCalibrationDefinitionRunsUseCase: ListCalibrationDefinitionRunsUseCase,
    private readonly getCalibrationDefinitionRunChartUseCase: GetCalibrationDefinitionRunChartUseCase,
    private readonly getCalibrationRunUseCase: GetCalibrationRunUseCase,
    private readonly getRunDeviceCalibrationUseCase: GetRunDeviceCalibrationUseCase,
    private readonly approveCalibrationRunUseCase: ApproveCalibrationRunUseCase,
    private readonly rejectCalibrationRunUseCase: RejectCalibrationRunUseCase,
    private readonly getActiveDeviceCalibrationUseCase: GetActiveDeviceCalibrationUseCase,
    private readonly listDeviceCalibrationsUseCase: ListDeviceCalibrationsUseCase,
    private readonly reportDeviceCalibrationWriteUseCase: ReportDeviceCalibrationWriteUseCase,
  ) {}

  @CanAccess({
    resource: "device",
    action: DEVICE_ACTION_ACCESS.calibrate.access,
    param: "deviceId",
  })
  @Implement(iotCalibrationContract.createCalibrationRun)
  createCalibrationRun(@Session() session: UserSession) {
    return implement(iotCalibrationContract.createCalibrationRun).handler(async ({ input }) => {
      await this.calibrationFlag.requireEnabled(session.user, "createCalibrationRun");

      const result = await this.createCalibrationRunUseCase.execute(input, session.user.id);

      if (result.isSuccess()) {
        return formatDates(result.value);
      }

      return throwOrpcFailure(result, this.logger, "createCalibrationRun");
    });
  }

  @CanAccess({
    resource: "device",
    action: DEVICE_ACTION_ACCESS.calibrate.access,
    param: "deviceId",
  })
  @Implement(iotCalibrationContract.createExternalCalibrationRun)
  createExternalCalibrationRun(@Session() session: UserSession) {
    return implement(iotCalibrationContract.createExternalCalibrationRun).handler(
      async ({ input }) => {
        await this.calibrationFlag.requireEnabled(session.user, "createExternalCalibrationRun");

        const result = await this.createExternalCalibrationRunUseCase.execute(
          input,
          session.user.id,
        );

        if (result.isSuccess()) {
          return formatDates(result.value);
        }

        return throwOrpcFailure(result, this.logger, "createExternalCalibrationRun");
      },
    );
  }

  @CanAccess({
    resource: "device",
    action: DEVICE_ACTION_ACCESS.viewCalibrationHistory.access,
    param: "deviceId",
  })
  @Implement(iotCalibrationContract.listDeviceCalibrationRuns)
  listDeviceCalibrationRuns(@Session() session: UserSession) {
    return implement(iotCalibrationContract.listDeviceCalibrationRuns).handler(
      async ({ input }) => {
        await this.calibrationFlag.requireEnabled(session.user, "listDeviceCalibrationRuns");

        const result = await this.listDeviceCalibrationRunsUseCase.execute(input.deviceId);

        if (result.isSuccess()) {
          return formatDatesList(result.value);
        }

        return throwOrpcFailure(result, this.logger, "listDeviceCalibrationRuns");
      },
    );
  }

  // Gated on the calibration, as its other routes are; the devices are scoped in the query.
  @CanAccess({ resource: "calibration_definition", action: "read", param: "definitionId" })
  @Implement(iotCalibrationContract.listCalibrationDefinitionRuns)
  listCalibrationDefinitionRuns(@Session() session: UserSession) {
    return implement(iotCalibrationContract.listCalibrationDefinitionRuns).handler(
      async ({ input }) => {
        await this.calibrationFlag.requireEnabled(session.user, "listCalibrationDefinitionRuns");

        const page = input.page ?? 1;
        const pageSize = input.pageSize ?? DEFAULT_PAGE_SIZE;
        const result = await this.listCalibrationDefinitionRunsUseCase.execute(
          input.definitionId,
          session.user.id,
          { testRuns: input.testRuns ?? false, page, pageSize },
        );

        if (result.isSuccess()) {
          return {
            ...toPage(result.value, page, pageSize, formatDatesList),
            testRunCount: result.value.testRunCount,
          };
        }

        return throwOrpcFailure(result, this.logger, "listCalibrationDefinitionRuns");
      },
    );
  }

  @CanAccess({ resource: "calibration_definition", action: "read", param: "definitionId" })
  @Implement(iotCalibrationContract.getCalibrationDefinitionRunChart)
  getCalibrationDefinitionRunChart(@Session() session: UserSession) {
    return implement(iotCalibrationContract.getCalibrationDefinitionRunChart).handler(
      async ({ input }) => {
        await this.calibrationFlag.requireEnabled(session.user, "getCalibrationDefinitionRunChart");

        const result = await this.getCalibrationDefinitionRunChartUseCase.execute(
          input.definitionId,
          session.user.id,
          input.testRuns ?? false,
        );

        if (result.isSuccess()) {
          return {
            runs: formatDatesList(result.value.runs),
            totalCount: result.value.totalCount,
          };
        }

        return throwOrpcFailure(result, this.logger, "getCalibrationDefinitionRunChart");
      },
    );
  }

  @Implement(iotCalibrationContract.getCalibrationRun)
  getCalibrationRun(@Session() session: UserSession) {
    return implement(iotCalibrationContract.getCalibrationRun).handler(async ({ input }) => {
      await this.calibrationFlag.requireEnabled(session.user, "getCalibrationRun");

      const result = await this.getCalibrationRunUseCase.execute(input.runId, session.user.id);

      if (result.isSuccess()) {
        return formatDates(result.value);
      }

      return throwOrpcFailure(result, this.logger, "getCalibrationRun");
    });
  }

  @Implement(iotCalibrationContract.getRunDeviceCalibration)
  getRunDeviceCalibration(@Session() session: UserSession) {
    return implement(iotCalibrationContract.getRunDeviceCalibration).handler(async ({ input }) => {
      await this.calibrationFlag.requireEnabled(session.user, "getRunDeviceCalibration");

      const result = await this.getRunDeviceCalibrationUseCase.execute(
        input.runId,
        session.user.id,
      );

      if (result.isSuccess()) {
        return result.value === null ? null : formatDates(result.value);
      }

      return throwOrpcFailure(result, this.logger, "getRunDeviceCalibration");
    });
  }

  @Implement(iotCalibrationContract.approveCalibrationRun)
  approveCalibrationRun(@Session() session: UserSession) {
    return implement(iotCalibrationContract.approveCalibrationRun).handler(async ({ input }) => {
      await this.calibrationFlag.requireEnabled(session.user, "approveCalibrationRun");

      const result = await this.approveCalibrationRunUseCase.execute(input.runId, session.user.id);

      if (result.isSuccess()) {
        return formatDates(result.value);
      }

      return throwOrpcFailure(result, this.logger, "approveCalibrationRun");
    });
  }

  @Implement(iotCalibrationContract.rejectCalibrationRun)
  rejectCalibrationRun(@Session() session: UserSession) {
    return implement(iotCalibrationContract.rejectCalibrationRun).handler(async ({ input }) => {
      await this.calibrationFlag.requireEnabled(session.user, "rejectCalibrationRun");

      const result = await this.rejectCalibrationRunUseCase.execute(input.runId, session.user.id);

      if (result.isSuccess()) {
        return formatDates(result.value);
      }

      return throwOrpcFailure(result, this.logger, "rejectCalibrationRun");
    });
  }

  @CanAccess({
    resource: "device",
    action: DEVICE_ACTION_ACCESS.viewCalibrationHistory.access,
    param: "deviceId",
  })
  @Implement(iotCalibrationContract.getActiveDeviceCalibration)
  getActiveDeviceCalibration(@Session() session: UserSession) {
    return implement(iotCalibrationContract.getActiveDeviceCalibration).handler(
      async ({ input }) => {
        await this.calibrationFlag.requireEnabled(session.user, "getActiveDeviceCalibration");

        const result = await this.getActiveDeviceCalibrationUseCase.execute(input.deviceId);

        if (result.isSuccess()) {
          return result.value === null ? null : formatDates(result.value);
        }

        return throwOrpcFailure(result, this.logger, "getActiveDeviceCalibration");
      },
    );
  }

  @CanAccess({
    resource: "device",
    action: DEVICE_ACTION_ACCESS.viewCalibrationHistory.access,
    param: "deviceId",
  })
  @Implement(iotCalibrationContract.listDeviceCalibrations)
  listDeviceCalibrations(@Session() session: UserSession) {
    return implement(iotCalibrationContract.listDeviceCalibrations).handler(async ({ input }) => {
      await this.calibrationFlag.requireEnabled(session.user, "listDeviceCalibrations");

      const result = await this.listDeviceCalibrationsUseCase.execute(input.deviceId);

      if (result.isSuccess()) {
        return formatDatesList(result.value);
      }

      return throwOrpcFailure(result, this.logger, "listDeviceCalibrations");
    });
  }

  @Implement(iotCalibrationContract.reportDeviceCalibrationWrite)
  reportDeviceCalibrationWrite(@Session() session: UserSession) {
    return implement(iotCalibrationContract.reportDeviceCalibrationWrite).handler(
      async ({ input }) => {
        await this.calibrationFlag.requireEnabled(session.user, "reportDeviceCalibrationWrite");

        const result = await this.reportDeviceCalibrationWriteUseCase.execute(
          input,
          session.user.id,
        );

        if (result.isSuccess()) {
          return formatDates(result.value);
        }

        return throwOrpcFailure(result, this.logger, "reportDeviceCalibrationWrite");
      },
    );
  }
}
