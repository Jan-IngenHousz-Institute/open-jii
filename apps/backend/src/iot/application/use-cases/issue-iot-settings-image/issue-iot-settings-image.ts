import { Inject, Injectable, Logger } from "@nestjs/common";

import type { DeviceActionFailure } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import { DEVICE_PROFILES } from "@repo/api/domains/iot/device-profile";
import { isComparableSerial } from "@repo/api/domains/iot/iot.schema";
import type { IotSettingsImage, IssueIotSettingsImageBody } from "@repo/api/domains/iot/iot.schema";
import { isReasonCode } from "@repo/api/shared/errors";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { AppError, Result, failure, success } from "../../../../common/utils/fp-utils";
import { zCredentialsWrite } from "../../../core/models/iot-device-action.model";
import type { IotDeviceDto } from "../../../core/models/iot-device.model";
import { AWS_PORT } from "../../../core/ports/aws.port";
import type { AwsPort, CertificateResult } from "../../../core/ports/aws.port";
import { IotDeviceActionRepository } from "../../../core/repositories/iot-device-action.repository";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";
import { AmbyteSettingsImage } from "../../services/ambyte-settings-image";
import { IssueIotCredentialsUseCase } from "../issue-iot-credentials/issue-iot-credentials";
import { OnboardDeviceUseCase } from "../onboard-device/onboard-device";
import { RotateIotCredentialsUseCase } from "../rotate-iot-credentials/rotate-iot-credentials";

/**
 * An Ambyte's bench flash in one request: every refusal first, then the credentials, a pending
 * credentials write, the onboarding to one experiment, and the settings image built from them in
 * memory. The private key and the Wi-Fi password exist only in the answer.
 */
@Injectable()
export class IssueIotSettingsImageUseCase {
  private readonly logger = new Logger(IssueIotSettingsImageUseCase.name);

  constructor(
    @Inject(AWS_PORT)
    private readonly awsPort: AwsPort,
    private readonly deviceRepository: IotDeviceRepository,
    private readonly actionRepository: IotDeviceActionRepository,
    private readonly issueCredentials: IssueIotCredentialsUseCase,
    private readonly rotateCredentials: RotateIotCredentialsUseCase,
    private readonly onboardDevice: OnboardDeviceUseCase,
    private readonly settingsImage: AmbyteSettingsImage,
  ) {}

  async execute(
    deviceId: string,
    body: IssueIotSettingsImageBody,
    userId: string,
  ): Promise<Result<IotSettingsImage>> {
    const { experimentId, network, timezone, firmwareVersion } = body;

    // The network carries a password, so it is not logged.
    this.logger.log({
      msg: "Issuing an Ambyte settings image",
      operation: "issueIotSettingsImage",
      deviceId,
      experimentId,
      userId,
    });

    const deviceResult = await this.deviceRepository.findById(deviceId);
    if (deviceResult.isFailure()) {
      return failure(deviceResult.error);
    }

    const device = deviceResult.value;
    if (!device) {
      return failure(
        AppError.notFound(
          `IotDevice with ID ${deviceId} not found`,
          ErrorCodes.IOT_DEVICE_NOT_FOUND,
        ),
      );
    }

    const checkResult = await this.checkBeforeIssuing(device, experimentId, timezone, userId);
    if (checkResult.isFailure()) {
      return failure(checkResult.error);
    }

    // Looked up before issuing, so a failure here revokes nothing. The adapter keeps a resolved
    // endpoint for the process, so onboarding's own lookup makes no second AWS call.
    const endpointResult = await this.awsPort.getIotDataEndpoint();
    if (endpointResult.isFailure()) {
      return failure(endpointResult.error);
    }

    const credentialsResult = await this.issueOrRotate(device, userId);
    if (credentialsResult.isFailure()) {
      return failure(credentialsResult.error);
    }

    // Started as soon as the certificate exists, since a rotation has already revoked the one the
    // unit holds. Pending until the bench reports the image on the unit, so a page closed before
    // then leaves the device marked as not holding its credentials.
    const writeResult = await this.actionRepository.startCredentialsWrite({
      deviceId,
      performedBy: userId,
      written: {
        thingName: device.thingName,
        experimentId,
        certificateId: credentialsResult.value.certificateId,
      },
    });
    if (writeResult.isFailure()) {
      return failure(writeResult.error);
    }

    const writeId = writeResult.value.id;
    const onboardResult = await this.onboardDevice.execute(deviceId, [experimentId], userId, false);
    if (onboardResult.isFailure()) {
      return this.failWrite(writeId, onboardResult.error);
    }

    const { thingName, endpoint, experiments } = onboardResult.value;
    const onboarded = experiments.find((experiment) => experiment.experimentId === experimentId);
    if (!onboarded) {
      return this.failWrite(
        writeId,
        AppError.internal(
          "Onboarding returned no topic for the picked experiment",
          ErrorCodes.IOT_CREDENTIALS_ISSUE_FAILED,
        ),
      );
    }

    const image = this.settingsImage.build({
      deviceName: checkResult.value,
      timezone,
      endpoint,
      thingName,
      topicPrefix: onboarded.topicPrefix,
      certificatePem: credentialsResult.value.certificatePem,
      privateKeyPem: credentialsResult.value.privateKey,
      network,
      firmwareVersion,
      flashTime: Math.floor(Date.now() / 1000),
    });

    return success({
      thingName,
      endpoint,
      offset: this.settingsImage.offset,
      image: image.toString("base64"),
      credentialsWriteId: writeId,
    });
  }

  // The unit never got the new certificate. The write keeps the error's reason code where it
  // has one, and a row that cannot be finished stays started, which marks the device all the same.
  private async failWrite(writeId: string, error: AppError): Promise<Result<never>> {
    this.logger.warn({
      msg: "Credentials were issued but no settings image was built; the next flash rotates them",
      writeId,
      errorCode: error.code,
    });

    const refusal = AppError.reasonRefusal(error);
    const failed: DeviceActionFailure =
      refusal !== null && isReasonCode(refusal.code)
        ? { step: "issue", code: refusal.code, values: refusal.details }
        : { step: "issue", code: "SETTINGS_IMAGE_NOT_BUILT", values: {} };
    const finishResult = await this.actionRepository.finish(
      writeId,
      { outcome: "failed", failure: failed },
      zCredentialsWrite,
    );
    if (finishResult.isFailure()) {
      this.logger.warn({ msg: "The credentials write stays started", writeId });
    }

    return failure(error);
  }

  // Every refusal that needs no AWS call, before a certificate is issued or rotated, so a
  // refused flash leaves the old certificate working. Resolves to the name the unit keeps.
  private async checkBeforeIssuing(
    device: IotDeviceDto,
    experimentId: string,
    timezone: string,
    userId: string,
  ): Promise<Result<string>> {
    const isOtherFamily = device.deviceType !== "ambyte" && device.deviceType !== "mobile";
    if (isOtherFamily) {
      const productName = DEVICE_PROFILES[device.deviceType].productName ?? device.deviceType;
      return failure(
        AppError.reason(
          `A ${productName} takes no settings image`,
          "FAMILY_TAKES_NO_SETTINGS_IMAGE",
          { productName },
        ),
      );
    }

    // A phone is refused here, by onboarding's own rule.
    const onboardingResult = await this.onboardDevice.checkOnboarding(
      device,
      [experimentId],
      userId,
    );
    if (onboardingResult.isFailure()) {
      return failure(onboardingResult.error);
    }

    // Issuing refuses this too, but only after the broker endpoint is looked up.
    const isRetired = device.status === "retired";
    if (isRetired) {
      return failure(
        AppError.reason(
          "A retired device cannot be issued a certificate. Reinstate it first.",
          "DEVICE_RETIRED",
          {},
        ),
      );
    }

    // The bench writes credentials only to a unit whose chip it can hold against the serial.
    const isUnitCheckable = isComparableSerial(device.serialNumber, "ambyte");
    if (!isUnitCheckable) {
      return failure(
        AppError.reason(
          `The device is registered as ${device.serialNumber}, which is not an address its unit can be checked against`,
          "UNIT_NOT_COMPARABLE",
          { deviceSerial: device.serialNumber },
        ),
      );
    }

    const deviceName = device.name?.trim() ?? "";
    const isNameMissing = deviceName === "";
    if (isNameMissing) {
      return failure(
        AppError.reason(
          "The device has no name. Give it one before flashing.",
          "DEVICE_NAME_MISSING",
          {},
        ),
      );
    }

    const isNameWritable = this.settingsImage.holdsDeviceName(deviceName);
    if (!isNameWritable) {
      return failure(
        AppError.reason(
          "The device's name does not fit the unit. Rename the device first.",
          "DEVICE_NAME_UNFIT_FOR_UNIT",
          { maxLength: this.settingsImage.maxNameLength },
        ),
      );
    }

    const isZoneKnown = this.settingsImage.holdsTimezone(timezone);
    if (!isZoneKnown) {
      return failure(
        AppError.reason(
          `The unit's firmware has no time zone ${timezone}`,
          "TIMEZONE_NOT_IN_FIRMWARE",
          { timezone },
        ),
      );
    }

    return success(deviceName);
  }

  // Rotating revokes the old certificate at once, so the answer is the only way the new one
  // reaches the unit.
  private issueOrRotate(device: IotDeviceDto, userId: string): Promise<Result<CertificateResult>> {
    const holdsCertificate = device.status === "active";

    return holdsCertificate
      ? this.rotateCredentials.execute(device.id, userId)
      : this.issueCredentials.execute(device.id, userId);
  }
}
