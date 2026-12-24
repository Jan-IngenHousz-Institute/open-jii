import { Inject, Injectable } from "@nestjs/common";

import { failure, success } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import { AWS_PORT } from "../../core/ports/aws.port";
import type { AwsPort } from "../../core/ports/aws.port";
import { IotDeviceRepository } from "../../core/repositories/iot-device.repository";
import type { ActiveCertificate } from "../../core/repositories/iot-device.repository";
import type { DeviceMaintenanceChange, DeviceMaintenanceStep } from "./device-maintenance-step";

/**
 * Gives certificates issued before AWS IoT Jobs was set up the policy that lets their device
 * receive a job. It attaches that policy alone, so it never undoes a narrower set of the others.
 */
@Injectable()
export class AttachJobsPolicyStep implements DeviceMaintenanceStep {
  readonly name = "attach-jobs-policy";

  constructor(
    private readonly deviceRepository: IotDeviceRepository,
    @Inject(AWS_PORT)
    private readonly awsPort: AwsPort,
  ) {}

  async listChanges(): Promise<Result<DeviceMaintenanceChange[]>> {
    // Read before the policy's targets: a certificate gets its policies before its device turns
    // active, so one issued in between is never listed as lacking them.
    const certificates = await this.deviceRepository.listActiveCertificates();
    if (certificates.isFailure()) {
      return failure(certificates.error);
    }

    const targets = await this.awsPort.listJobsPolicyTargets();
    if (targets.isFailure()) {
      return failure(targets.error);
    }

    const carriers = new Set(targets.value);
    const lacking = certificates.value.filter(
      ({ certificateArn }) => !carriers.has(certificateArn),
    );

    return success(
      lacking.map((certificate) => ({
        subject: certificate.deviceId,
        apply: () => this.attach(certificate),
      })),
    );
  }

  private async attach({ deviceId, certificateArn }: ActiveCertificate): Promise<Result<boolean>> {
    const device = await this.deviceRepository.findById(deviceId);
    if (device.isFailure()) {
      return failure(device.error);
    }

    const isStillInUse =
      device.value?.status === "active" && device.value.certificateArn === certificateArn;
    if (!isStillInUse) {
      return success(false);
    }

    const attached = await this.awsPort.attachJobsPolicy(certificateArn);

    return attached.isFailure() ? failure(attached.error) : success(true);
  }
}
