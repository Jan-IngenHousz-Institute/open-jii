import { Inject, Injectable, Logger } from "@nestjs/common";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { AppError, Result, failure, success } from "../../../../common/utils/fp-utils";
import { AWS_PORT } from "../../../core/ports/aws.port";
import type { AwsPort, CertificateResult } from "../../../core/ports/aws.port";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository.ts";
import { IotCertificateRevocationWorker } from "../../services/iot-certificate-revocation.worker.ts";

@Injectable()
export class RotateIotCredentialsUseCase {
  private readonly logger = new Logger(RotateIotCredentialsUseCase.name);

  constructor(
    @Inject(AWS_PORT)
    private readonly awsPort: AwsPort,
    private readonly deviceRepository: IotDeviceRepository,
    private readonly revocations: IotCertificateRevocationWorker,
  ) {}

  async execute(deviceId: string, userId: string): Promise<Result<CertificateResult>> {
    this.logger.log({
      msg: "Rotating device credentials",
      operation: "rotateIotCredentials",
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

    if (device.status !== "active" || !device.certificateId || !device.certificateArn) {
      return failure(
        AppError.badRequest(
          `Only an active device can rotate its certificate (current status: ${device.status})`,
          ErrorCodes.IOT_CREDENTIALS_INVALID_STATE,
        ),
      );
    }

    const oldCertificateId = device.certificateId;
    const oldCertificateArn = device.certificateArn;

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
      const updated = await this.deviceRepository.saveCertificate(tx, deviceId, cert, device);
      if (updated) {
        await this.revocations.owe(tx, {
          certificateId: oldCertificateId,
          certificateArn: oldCertificateArn,
          deviceId: device.id,
          thingName: device.thingName,
          thingArn: device.thingArn,
        });
      }
      return updated;
    });
    if (updateResult.isFailure() || !updateResult.value) {
      await this.detachAndRevoke(device.thingName, cert);
      return updateResult.isFailure()
        ? failure(updateResult.error)
        : failure(
            AppError.internal(
              "Failed to persist rotated credentials",
              ErrorCodes.IOT_CREDENTIALS_ROTATE_FAILED,
            ),
          );
    }

    await this.revocations.drain(oldCertificateId);
    return success(cert);
  }

  private async revokeCertificate(certificateId: string): Promise<void> {
    const revoke = await this.awsPort.setCertificateStatus(certificateId, "REVOKED");
    if (revoke.isFailure()) {
      this.logger.warn({ msg: "Cleanup failed: revoke new cert", certificateId });
    }
  }

  private async detachAndRevoke(thingName: string, cert: CertificateResult): Promise<void> {
    const detach = await this.awsPort.detachThingPrincipal(thingName, cert.certificateArn);
    if (detach.isFailure()) {
      this.logger.warn({ msg: "Cleanup failed: detach new principal", thingName });
    }
    await this.revokeCertificate(cert.certificateId);
  }
}
