import { Controller, Logger } from "@nestjs/common";
import { Implement } from "@orpc/nest";
import { implement } from "@orpc/server";
import { Session } from "@thallesp/nestjs-better-auth";
import type { UserSession } from "@thallesp/nestjs-better-auth";

import { DEVICE_ACTION_ACCESS } from "@repo/api/domains/iot/device-actions";
import { iotContract } from "@repo/api/domains/iot/iot.contract";

import { AuthorizationService } from "../../authorization/authorization.service";
import { CanAccess } from "../../authorization/can-access.decorator";
import { CanCreateInOrg } from "../../authorization/can-create-in-org.guard";
import { resolveResourceCapabilities } from "../../authorization/resource-capabilities";
import { formatDates, formatDatesList } from "../../common/utils/date-formatter";
import { throwOrpcFailure } from "../../common/utils/orpc-fp";
import { CalibrationFlagService } from "../application/services/calibration-flag.service";
import { DeviceDataSourceService } from "../application/services/device-data-source.service";
import { BulkRegisterIotDevicesUseCase } from "../application/use-cases/bulk-register-iot-devices/bulk-register-iot-devices";
import { DeleteIotDeviceUseCase } from "../application/use-cases/delete-iot-device/delete-iot-device";
import { EnsureMobileDeviceUseCase } from "../application/use-cases/ensure-mobile-device/ensure-mobile-device";
import { GetDeviceMonitoringUseCase } from "../application/use-cases/get-device-monitoring/get-device-monitoring";
import { GetDeviceObservedExperimentsUseCase } from "../application/use-cases/get-device-observed-experiments/get-device-observed-experiments";
import { GetIotDeviceActivityUseCase } from "../application/use-cases/get-iot-device-activity/get-iot-device-activity";
import { GetIotDeviceFirmwareHistoryUseCase } from "../application/use-cases/get-iot-device-firmware-history/get-iot-device-firmware-history";
import { GetIotDeviceUseCase } from "../application/use-cases/get-iot-device/get-iot-device";
import { GetIotFleetMonitoringUseCase } from "../application/use-cases/get-iot-fleet-monitoring/get-iot-fleet-monitoring";
import { IssueIotCredentialsUseCase } from "../application/use-cases/issue-iot-credentials/issue-iot-credentials";
import { LookupIotDeviceUseCase } from "../application/use-cases/lookup-iot-device/lookup-iot-device";
import { RegisterIotDeviceUseCase } from "../application/use-cases/register-iot-device/register-iot-device";
import { ReinstateIotDeviceUseCase } from "../application/use-cases/reinstate-iot-device/reinstate-iot-device";
import { RetireIotDeviceUseCase } from "../application/use-cases/retire-iot-device/retire-iot-device";
import { RevokeIotCredentialsUseCase } from "../application/use-cases/revoke-iot-credentials/revoke-iot-credentials";
import { RotateIotCredentialsUseCase } from "../application/use-cases/rotate-iot-credentials/rotate-iot-credentials";
import { SetIotDeviceBenchReferenceUseCase } from "../application/use-cases/set-iot-device-bench-reference/set-iot-device-bench-reference";
import { UpdateIotDeviceUseCase } from "../application/use-cases/update-iot-device/update-iot-device";

@Controller()
export class IotDeviceController {
  private readonly logger = new Logger(IotDeviceController.name);

  constructor(
    private readonly registerIotDeviceUseCase: RegisterIotDeviceUseCase,
    private readonly bulkRegisterIotDevicesUseCase: BulkRegisterIotDevicesUseCase,
    private readonly ensureMobileDeviceUseCase: EnsureMobileDeviceUseCase,
    private readonly getIotDeviceUseCase: GetIotDeviceUseCase,
    private readonly lookupIotDeviceUseCase: LookupIotDeviceUseCase,
    private readonly getIotDeviceActivityUseCase: GetIotDeviceActivityUseCase,
    private readonly getDeviceMonitoringUseCase: GetDeviceMonitoringUseCase,
    private readonly getIotFleetMonitoringUseCase: GetIotFleetMonitoringUseCase,
    private readonly listDeviceObservedExperimentsUseCase: GetDeviceObservedExperimentsUseCase,
    private readonly getIotDeviceFirmwareHistoryUseCase: GetIotDeviceFirmwareHistoryUseCase,
    private readonly updateIotDeviceUseCase: UpdateIotDeviceUseCase,
    private readonly deleteIotDeviceUseCase: DeleteIotDeviceUseCase,
    private readonly issueIotCredentialsUseCase: IssueIotCredentialsUseCase,
    private readonly revokeIotCredentialsUseCase: RevokeIotCredentialsUseCase,
    private readonly rotateIotCredentialsUseCase: RotateIotCredentialsUseCase,
    private readonly retireIotDeviceUseCase: RetireIotDeviceUseCase,
    private readonly reinstateIotDeviceUseCase: ReinstateIotDeviceUseCase,
    private readonly setIotDeviceBenchReferenceUseCase: SetIotDeviceBenchReferenceUseCase,
    private readonly authz: AuthorizationService,
    private readonly dataSource: DeviceDataSourceService,
    private readonly calibrationFlag: CalibrationFlagService,
  ) {}

  // Declared before the {deviceId} routes: the static "monitoring" segment
  // must never be read as a device id.
  @Implement(iotContract.getIotFleetMonitoring)
  getIotFleetMonitoring(@Session() session: UserSession) {
    return implement(iotContract.getIotFleetMonitoring).handler(async ({ input }) => {
      const source = await this.dataSource.sourceFor(session.user);
      const result = await this.getIotFleetMonitoringUseCase.execute(
        session.user.id,
        { from: input.from, to: input.to, bucket: input.bucket },
        source,
      );

      if (result.isSuccess()) {
        return result.value;
      }

      return throwOrpcFailure(result, this.logger, "getIotFleetMonitoring");
    });
  }

  // Declared before the {deviceId} routes for the same reason. The repository scopes the
  // lookup to devices the caller can see, so no device guard applies.
  @Implement(iotContract.lookupIotDevice)
  lookupIotDevice(@Session() session: UserSession) {
    return implement(iotContract.lookupIotDevice).handler(async ({ input }) => {
      const result = await this.lookupIotDeviceUseCase.execute(input, session.user.id);

      if (result.isSuccess()) {
        const { device, fits, uncomparable } = result.value;
        return {
          device: device === null ? null : formatDates(device),
          ...(fits ? { fits: formatDatesList(fits) } : {}),
          ...(uncomparable ? { uncomparable: formatDatesList(uncomparable) } : {}),
        };
      }

      return throwOrpcFailure(result, this.logger, "lookupIotDevice");
    });
  }

  @CanCreateInOrg()
  @Implement(iotContract.registerIotDevice)
  registerIotDevice(@Session() session: UserSession) {
    return implement(iotContract.registerIotDevice).handler(async ({ input }) => {
      const result = await this.registerIotDeviceUseCase.execute(
        input,
        session.user.id,
        input.organizationId ?? null,
      );

      if (result.isSuccess()) {
        return formatDates(result.value);
      }

      return throwOrpcFailure(result, this.logger, "registerIotDevice");
    });
  }

  @CanCreateInOrg()
  @Implement(iotContract.bulkRegisterIotDevices)
  bulkRegisterIotDevices(@Session() session: UserSession) {
    return implement(iotContract.bulkRegisterIotDevices).handler(async ({ input }) => {
      const result = await this.bulkRegisterIotDevicesUseCase.execute(input, session.user.id);

      if (result.isSuccess()) {
        const { devices, ...rest } = result.value;
        return {
          ...rest,
          devices: devices.map((row) => ({
            ...row,
            device: row.device === null ? null : formatDates(row.device),
          })),
        };
      }

      return throwOrpcFailure(result, this.logger, "bulkRegisterIotDevices");
    });
  }

  @Implement(iotContract.ensureMobileDevice)
  ensureMobileDevice(@Session() session: UserSession) {
    return implement(iotContract.ensureMobileDevice).handler(async ({ input }) => {
      const result = await this.ensureMobileDeviceUseCase.execute(input, session.user.id);

      if (result.isSuccess()) {
        return formatDates(result.value);
      }

      return throwOrpcFailure(result, this.logger, "ensureMobileDevice");
    });
  }

  @CanAccess({
    resource: "device",
    action: DEVICE_ACTION_ACCESS.viewDetails.access,
    param: "deviceId",
  })
  @Implement(iotContract.getIotDevice)
  getIotDevice(@Session() session: UserSession) {
    return implement(iotContract.getIotDevice).handler(async ({ input }) => {
      const result = await this.getIotDeviceUseCase.execute(input.deviceId, session.user.id);

      if (result.isSuccess()) {
        // The caller's effective capabilities ride along so the web app can gate the
        // Collaborators tab, the credentials surface and the danger zone on
        // capability rather than on `createdBy` — a "Can edit" grantee holds all
        // three. Resolved after the fetch succeeded, so a 404 stays a 404.
        const capabilities = await resolveResourceCapabilities(
          this.authz,
          session.user.id,
          "device",
          input.deviceId,
        );
        // The transfer route refuses a phone's own device, so nobody is offered it.
        const isPhone = result.value.deviceType === "mobile";
        return {
          ...formatDates(result.value),
          capabilities: { ...capabilities, canTransfer: capabilities.canTransfer && !isPhone },
        };
      }

      return throwOrpcFailure(result, this.logger, "getIotDevice");
    });
  }

  @CanAccess({
    resource: "device",
    action: DEVICE_ACTION_ACCESS.viewMonitoring.access,
    param: "deviceId",
  })
  @Implement(iotContract.getIotDeviceActivity)
  getIotDeviceActivity(@Session() session: UserSession) {
    return implement(iotContract.getIotDeviceActivity).handler(async ({ input }) => {
      const source = await this.dataSource.sourceFor(session.user);
      const result = await this.getIotDeviceActivityUseCase.execute(
        input.deviceId,
        session.user.id,
        source,
      );

      if (result.isSuccess()) {
        return result.value;
      }

      return throwOrpcFailure(result, this.logger, "getIotDeviceActivity");
    });
  }

  @CanAccess({
    resource: "device",
    action: DEVICE_ACTION_ACCESS.viewMonitoring.access,
    param: "deviceId",
  })
  @Implement(iotContract.listDeviceObservedExperiments)
  listDeviceObservedExperiments(@Session() session: UserSession) {
    return implement(iotContract.listDeviceObservedExperiments).handler(async ({ input }) => {
      const source = await this.dataSource.sourceFor(session.user);
      const result = await this.listDeviceObservedExperimentsUseCase.execute(
        input.deviceId,
        input.from,
        input.to,
        session.user.id,
        source,
      );

      if (result.isSuccess()) {
        return { experiments: result.value };
      }

      return throwOrpcFailure(result, this.logger, "listDeviceObservedExperiments");
    });
  }

  @CanAccess({
    resource: "device",
    action: DEVICE_ACTION_ACCESS.viewFirmwareHistory.access,
    param: "deviceId",
  })
  @Implement(iotContract.getDeviceFirmwareHistory)
  getDeviceFirmwareHistory(@Session() session: UserSession) {
    return implement(iotContract.getDeviceFirmwareHistory).handler(async ({ input }) => {
      const source = await this.dataSource.sourceFor(session.user);
      const result = await this.getIotDeviceFirmwareHistoryUseCase.execute(
        input.deviceId,
        input.from,
        input.to,
        input.bucket,
        session.user.id,
        source,
      );

      if (result.isSuccess()) {
        return { versions: result.value };
      }

      return throwOrpcFailure(result, this.logger, "getDeviceFirmwareHistory");
    });
  }

  @CanAccess({
    resource: "device",
    action: DEVICE_ACTION_ACCESS.viewMonitoring.access,
    param: "deviceId",
  })
  @Implement(iotContract.getDeviceMonitoring)
  getDeviceMonitoring(@Session() session: UserSession) {
    return implement(iotContract.getDeviceMonitoring).handler(async ({ input }) => {
      const source = await this.dataSource.sourceFor(session.user);
      const result = await this.getDeviceMonitoringUseCase.execute(
        input.deviceId,
        input.from,
        input.to,
        input.bucket,
        session.user.id,
        source,
      );

      if (result.isSuccess()) {
        return result.value;
      }

      return throwOrpcFailure(result, this.logger, "getDeviceMonitoring");
    });
  }

  @CanAccess({
    resource: "device",
    action: DEVICE_ACTION_ACCESS.rename.access,
    param: "deviceId",
  })
  @Implement(iotContract.updateIotDevice)
  updateIotDevice(@Session() session: UserSession) {
    return implement(iotContract.updateIotDevice).handler(async ({ input }) => {
      const { deviceId, ...body } = input;
      const result = await this.updateIotDeviceUseCase.execute(deviceId, body, session.user.id);

      if (result.isSuccess()) {
        return formatDates(result.value);
      }

      return throwOrpcFailure(result, this.logger, "updateIotDevice");
    });
  }

  @CanAccess({
    resource: "device",
    action: DEVICE_ACTION_ACCESS.delete.access,
    param: "deviceId",
  })
  @Implement(iotContract.deleteIotDevice)
  deleteIotDevice(@Session() session: UserSession) {
    return implement(iotContract.deleteIotDevice).handler(async ({ input }) => {
      const result = await this.deleteIotDeviceUseCase.execute(input.deviceId, session.user.id);

      if (result.isSuccess()) {
        return undefined;
      }

      return throwOrpcFailure(result, this.logger, "deleteIotDevice");
    });
  }

  @CanAccess({
    resource: "device",
    action: DEVICE_ACTION_ACCESS.manageCredentials.access,
    param: "deviceId",
  })
  @Implement(iotContract.issueIotCredentials)
  issueIotCredentials(@Session() session: UserSession) {
    return implement(iotContract.issueIotCredentials).handler(async ({ input }) => {
      const result = await this.issueIotCredentialsUseCase.execute(input.deviceId, session.user.id);

      if (result.isSuccess()) {
        return result.value;
      }

      return throwOrpcFailure(result, this.logger, "issueIotCredentials");
    });
  }

  @CanAccess({
    resource: "device",
    action: DEVICE_ACTION_ACCESS.manageCredentials.access,
    param: "deviceId",
  })
  @Implement(iotContract.rotateIotCredentials)
  rotateIotCredentials(@Session() session: UserSession) {
    return implement(iotContract.rotateIotCredentials).handler(async ({ input }) => {
      const result = await this.rotateIotCredentialsUseCase.execute(
        input.deviceId,
        session.user.id,
      );

      if (result.isSuccess()) {
        return result.value;
      }

      return throwOrpcFailure(result, this.logger, "rotateIotCredentials");
    });
  }

  @CanAccess({
    resource: "device",
    action: DEVICE_ACTION_ACCESS.manageCredentials.access,
    param: "deviceId",
  })
  @Implement(iotContract.revokeIotCredentials)
  revokeIotCredentials(@Session() session: UserSession) {
    return implement(iotContract.revokeIotCredentials).handler(async ({ input }) => {
      const result = await this.revokeIotCredentialsUseCase.execute(
        input.deviceId,
        session.user.id,
      );

      if (result.isSuccess()) {
        return formatDates(result.value);
      }

      return throwOrpcFailure(result, this.logger, "revokeIotCredentials");
    });
  }

  @CanAccess({
    resource: "device",
    action: DEVICE_ACTION_ACCESS.retire.access,
    param: "deviceId",
  })
  @Implement(iotContract.retireIotDevice)
  retireIotDevice(@Session() session: UserSession) {
    return implement(iotContract.retireIotDevice).handler(async ({ input }) => {
      const result = await this.retireIotDeviceUseCase.execute(input.deviceId, session.user.id);

      if (result.isSuccess()) {
        return formatDates(result.value);
      }

      return throwOrpcFailure(result, this.logger, "retireIotDevice");
    });
  }

  @CanAccess({
    resource: "device",
    action: DEVICE_ACTION_ACCESS.reinstate.access,
    param: "deviceId",
  })
  @Implement(iotContract.reinstateIotDevice)
  reinstateIotDevice(@Session() session: UserSession) {
    return implement(iotContract.reinstateIotDevice).handler(async ({ input }) => {
      const result = await this.reinstateIotDeviceUseCase.execute(input.deviceId, session.user.id);

      if (result.isSuccess()) {
        return formatDates(result.value);
      }

      return throwOrpcFailure(result, this.logger, "reinstateIotDevice");
    });
  }

  @CanAccess({
    resource: "device",
    action: DEVICE_ACTION_ACCESS.markBenchReference.access,
    param: "deviceId",
  })
  @Implement(iotContract.markIotDeviceBenchReference)
  markIotDeviceBenchReference(@Session() session: UserSession) {
    return implement(iotContract.markIotDeviceBenchReference).handler(async ({ input }) => {
      await this.calibrationFlag.requireEnabled(session.user, "markIotDeviceBenchReference");

      const result = await this.setIotDeviceBenchReferenceUseCase.execute(
        input.deviceId,
        session.user.id,
        true,
      );

      if (result.isSuccess()) {
        return formatDates(result.value);
      }

      return throwOrpcFailure(result, this.logger, "markIotDeviceBenchReference");
    });
  }

  @CanAccess({
    resource: "device",
    action: DEVICE_ACTION_ACCESS.markBenchReference.access,
    param: "deviceId",
  })
  @Implement(iotContract.unmarkIotDeviceBenchReference)
  unmarkIotDeviceBenchReference(@Session() session: UserSession) {
    return implement(iotContract.unmarkIotDeviceBenchReference).handler(async ({ input }) => {
      await this.calibrationFlag.requireEnabled(session.user, "unmarkIotDeviceBenchReference");

      const result = await this.setIotDeviceBenchReferenceUseCase.execute(
        input.deviceId,
        session.user.id,
        false,
      );

      if (result.isSuccess()) {
        return formatDates(result.value);
      }

      return throwOrpcFailure(result, this.logger, "unmarkIotDeviceBenchReference");
    });
  }
}
