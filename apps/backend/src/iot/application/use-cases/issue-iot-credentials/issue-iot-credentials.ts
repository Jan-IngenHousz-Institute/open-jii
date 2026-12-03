import { Inject, Injectable, Logger } from "@nestjs/common";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { AppError, Result, failure, success } from "../../../../common/utils/fp-utils";
import { ExperimentDataOutboxWorker } from "../../../../experiments/application/services/experiment-data-outbox.worker";
import { ExperimentDataOutboxRepository } from "../../../../experiments/core/repositories/experiment-data-outbox.repository";
import { AWS_PORT } from "../../../core/ports/aws.port";
import type { AwsPort, CertificateResult } from "../../../core/ports/aws.port";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";
import { DeviceThingService } from "../../services/device-thing";

@Injectable()
export class IssueIotCredentialsUseCase {
  private readonly logger = new Logger(IssueIotCredentialsUseCase.name);

  constructor(
    @Inject(AWS_PORT)
    private readonly awsPort: AwsPort,
    private readonly deviceRepository: IotDeviceRepository,
    private readonly outboxRepository: ExperimentDataOutboxRepository,
    private readonly outboxWorker: ExperimentDataOutboxWorker,
    private readonly deviceThingService: DeviceThingService,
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
    const found = deviceResult.value;
    if (!found) {
      return failure(
        AppError.notFound(
          `IotDevice with ID ${deviceId} not found`,
          ErrorCodes.IOT_DEVICE_NOT_FOUND,
        ),
      );
    }

    if (found.deviceType === "mobile") {
      return failure(
        AppError.badRequest(
          "Certificate issuance does not apply to mobile devices",
          ErrorCodes.IOT_CREDENTIALS_INVALID_STATE,
        ),
      );
    }

    // Allowed from pending (never provisioned) or revoked (re-provision the same
    // device). Blocked while a live certificate exists: rotate or revoke first.
    if (found.status === "retired") {
      return failure(
        AppError.badRequest(
          "A retired device cannot be issued a certificate. Reinstate it first.",
          ErrorCodes.IOT_CREDENTIALS_INVALID_STATE,
        ),
      );
    }

    if (found.status === "active" || found.certificateId !== null) {
      return failure(
        AppError.badRequest(
          `Device already has a certificate (status: ${found.status}). Rotate or revoke it first.`,
          ErrorCodes.IOT_CREDENTIALS_INVALID_STATE,
        ),
      );
    }

    // A device registered by connection has no thing yet (decision 2).
    const thingResult = await this.deviceThingService.ensureThing(found);
    if (thingResult.isFailure()) {
      return failure(thingResult.error);
    }
    const device = thingResult.value;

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
      const updated = await this.deviceRepository.saveCertificate(tx, deviceId, cert, found);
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
