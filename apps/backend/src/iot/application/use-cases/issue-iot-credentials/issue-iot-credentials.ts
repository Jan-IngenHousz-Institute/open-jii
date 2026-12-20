import { Inject, Injectable, Logger } from "@nestjs/common";

import { DEVICE_PROFILES } from "@repo/api/domains/iot/device-profile";
import { zBrokerlessDeviceType } from "@repo/api/domains/iot/iot.schema";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { AppError, Result, failure, success } from "../../../../common/utils/fp-utils";
import { ExperimentDataOutboxWorker } from "../../../../experiments/application/services/experiment-data-outbox.worker";
import { ExperimentDataOutboxRepository } from "../../../../experiments/core/repositories/experiment-data-outbox.repository";
import type { IotDeviceDto } from "../../../core/models/iot-device.model";
import { AWS_PORT } from "../../../core/ports/aws.port";
import type { AwsPort, CertificateResult } from "../../../core/ports/aws.port";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";

@Injectable()
export class IssueIotCredentialsUseCase {
  private readonly logger = new Logger(IssueIotCredentialsUseCase.name);

  constructor(
    @Inject(AWS_PORT)
    private readonly awsPort: AwsPort,
    private readonly deviceRepository: IotDeviceRepository,
    private readonly outboxRepository: ExperimentDataOutboxRepository,
    private readonly outboxWorker: ExperimentDataOutboxWorker,
  ) {}

  async execute(deviceId: string, userId: string): Promise<Result<CertificateResult>> {
    this.logger.log({
      msg: "Issuing device credentials",
      operation: "issueIotCredentials",
      deviceId,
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

    const brokerless = zBrokerlessDeviceType.safeParse(device.deviceType);
    if (brokerless.success) {
      const productName = DEVICE_PROFILES[brokerless.data].productName ?? brokerless.data;
      return failure(
        AppError.reason(
          `A ${productName} never connects to the broker, so it has no credentials to issue`,
          "FAMILY_NEVER_CONNECTS",
          { deviceType: brokerless.data, productName },
        ),
      );
    }

    // Allowed from pending (never provisioned) or revoked (re-provision the same
    // device). Blocked while a live certificate exists: rotate or revoke first.
    if (device.status === "retired") {
      return failure(
        AppError.badRequest(
          "A retired device cannot be issued a certificate. Reinstate it first.",
          ErrorCodes.IOT_CREDENTIALS_INVALID_STATE,
        ),
      );
    }

    if (device.status === "active") {
      return failure(
        AppError.badRequest(
          `Device already has a certificate (status: ${device.status}). Rotate or revoke it first.`,
          ErrorCodes.IOT_CREDENTIALS_INVALID_STATE,
        ),
      );
    }

    const thingResult = await this.ensureThing(device);
    if (thingResult.isFailure()) {
      return failure(thingResult.error);
    }

    const certResult = await this.awsPort.createDeviceCertificate();
    if (certResult.isFailure()) {
      return failure(certResult.error);
    }
    const cert = certResult.value;

    const attachResult = await this.awsPort.attachThingPrincipal(
      device.thingName,
      cert.certificateArn,
    );
    if (attachResult.isFailure()) {
      await this.revokeCertificate(cert.certificateId);
      return failure(attachResult.error);
    }

    const policyResult = await this.awsPort.attachDevicePolicies(cert.certificateArn);
    if (policyResult.isFailure()) {
      await this.detachAndRevoke(device.thingName, cert);
      return failure(policyResult.error);
    }

    const updateResult = await this.deviceRepository.transaction(async (tx) => {
      const updated = await this.deviceRepository.update(tx, deviceId, {
        certificateId: cert.certificateId,
        certificateArn: cert.certificateArn,
        status: "active",
      });
      if (updated) {
        await this.outboxRepository.owe(tx, [
          { recordType: "device", recordId: deviceId, experimentId: null },
        ]);
      }
      return updated;
    });
    if (updateResult.isFailure() || !updateResult.value) {
      await this.detachAndRevoke(device.thingName, cert);
      return updateResult.isFailure()
        ? failure(updateResult.error)
        : failure(
            AppError.internal(
              "Failed to persist issued credentials",
              ErrorCodes.IOT_CREDENTIALS_ISSUE_FAILED,
            ),
          );
    }

    this.outboxWorker.nudge();
    return success(cert);
  }

  // The thing is created on first issue, under the name registration stored, and its ARN is
  // saved before any certificate exists. A failure after the save leaves the ARN for the next
  // attempt; a failure before it is retried through createThing, which returns the thing that
  // exists. Either way the failure paths below never touch the thing.
  private async ensureThing(device: IotDeviceDto): Promise<Result<void>> {
    if (device.thingArn !== null) {
      return success(undefined);
    }

    const thingResult = await this.awsPort.createThing({
      thingName: device.thingName,
      attributes: { deviceType: device.deviceType, serialNumber: device.serialNumber },
    });
    if (thingResult.isFailure()) {
      return failure(thingResult.error);
    }

    // The registry's lakehouse copy holds no ARN, so saving it owes the copy nothing.
    const saveResult = await this.deviceRepository.transaction((tx) =>
      this.deviceRepository.update(tx, device.id, { thingArn: thingResult.value.thingArn }),
    );
    if (saveResult.isFailure()) {
      return failure(saveResult.error);
    }

    return success(undefined);
  }

  // Revoke a certificate that never became live. Best-effort: the caller is
  // already returning a failure, so log and move on.
  private async revokeCertificate(certificateId: string): Promise<void> {
    const revoke = await this.awsPort.setCertificateStatus(certificateId, "REVOKED");
    if (revoke.isFailure()) {
      this.logger.warn({ msg: "Cleanup failed: revoke cert", certificateId });
    }
  }

  private async detachAndRevoke(thingName: string, cert: CertificateResult): Promise<void> {
    const detach = await this.awsPort.detachThingPrincipal(thingName, cert.certificateArn);
    if (detach.isFailure()) {
      this.logger.warn({ msg: "Cleanup failed: detach principal", thingName });
    }
    await this.revokeCertificate(cert.certificateId);
  }
}
