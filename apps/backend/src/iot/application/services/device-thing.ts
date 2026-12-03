import { Inject, Injectable, Logger } from "@nestjs/common";

import { ErrorCodes } from "../../../common/utils/error-codes.ts";
import { AppError, Result, failure, tryCatch } from "../../../common/utils/fp-utils.ts";
import { ExperimentDataOutboxWorker } from "../../../experiments/application/services/experiment-data-outbox.worker.ts";
import { ExperimentDataOutboxRepository } from "../../../experiments/core/repositories/experiment-data-outbox.repository.ts";
import type { IotDeviceDto } from "../../core/models/iot-device.model.ts";
import { MAX_THING_NAME_LENGTH } from "../../core/models/thing-name.ts";
import { AWS_PORT } from "../../core/ports/aws.port.ts";
import type { AwsPort, DescribedThing } from "../../core/ports/aws.port.ts";
import { IotDeviceRepository } from "../../core/repositories/iot-device.repository.ts";
import type { ThingClaim, ThingOperation } from "../../core/repositories/iot-device.repository.ts";

const OWNER_ATTRIBUTE = "openJiiDeviceId";

@Injectable()
export class DeviceThingService {
  private readonly logger = new Logger(DeviceThingService.name);

  constructor(
    @Inject(AWS_PORT)
    private readonly awsPort: AwsPort,
    private readonly deviceRepository: IotDeviceRepository,
    private readonly outboxRepository: ExperimentDataOutboxRepository,
    private readonly outboxWorker: ExperimentDataOutboxWorker,
  ) {}

  async claim(deviceId: string, operation: ThingOperation): Promise<Result<ThingClaim>> {
    return this.deviceRepository.transaction(async (tx) => {
      const current = await this.deviceRepository.findByIdForUpdate(tx, deviceId);
      if (!current) {
        throw AppError.notFound(
          `IotDevice with ID ${deviceId} not found`,
          ErrorCodes.IOT_DEVICE_NOT_FOUND,
        );
      }
      if (current.status === "retired" && operation !== "deleting") {
        throw AppError.badRequest(
          operation === "retiring" ? "Device is already retired" : "Device is retired",
          ErrorCodes.IOT_CREDENTIALS_INVALID_STATE,
        );
      }
      return this.deviceRepository.claimThingOperation(tx, current, operation);
    });
  }

  async ensureThing(device: IotDeviceDto, mobileUserId?: string): Promise<Result<IotDeviceDto>> {
    const claimed = await this.claim(device.id, "provisioning");
    if (claimed.isFailure()) return failure(claimed.error);

    const claim = claimed.value;
    const current = claim.device;
    let thingArn = current.thingArn;
    let lifecycle = current.thingLifecycle;
    const activate = mobileUserId !== undefined && current.status === "registered";

    const result = await tryCatch(async () => {
      if (!thingArn) {
        if (current.thingName.length > MAX_THING_NAME_LENGTH) {
          throw AppError.badRequest("The derived AWS Thing name exceeds 128 characters");
        }
        await this.deviceRepository.requireThingClaim(claim);
        const thing = await this.awsPort.createThing(
          {
            thingName: current.thingName,
            attributes: {
              deviceType: current.deviceType,
              serialNumber: current.serialNumber,
              [OWNER_ATTRIBUTE]: current.id,
            },
          },
          () => this.deviceRepository.requireThingClaim(claim),
        );
        if (thing.isFailure()) {
          lifecycle =
            thing.error.code === String(ErrorCodes.AWS_IOT_THING_ALREADY_EXISTS)
              ? null
              : "attempted";
          throw thing.error;
        }
        thingArn = thing.value.thingArn;
        lifecycle = "attempted";
      }

      if (mobileUserId !== undefined) await this.attachMobileIdentity(claim, mobileUserId);

      const saved = await this.deviceRepository.transaction(async (tx) => {
        const updated = await this.deviceRepository.finishThingOperation(tx, claim, {
          thingArn,
          thingLifecycle: null,
          ...(activate ? { status: "active" } : {}),
        });
        if (activate) {
          await this.outboxRepository.owe(tx, [
            { recordType: "device", recordId: device.id, experimentId: null },
          ]);
        }
        return updated;
      });
      if (saved.isFailure()) throw saved.error;
      if (activate) this.outboxWorker.nudge();
      return saved.value;
    });

    if (result.isFailure()) {
      const released = await this.release(claim, lifecycle);
      if (
        released === false &&
        !current.thingArn &&
        current.thingName.length <= MAX_THING_NAME_LENGTH
      ) {
        await this.compensateLateCreate(current);
      }
    }

    return result;
  }

  async release(
    claim: ThingClaim,
    lifecycle: IotDeviceDto["thingLifecycle"],
  ): Promise<boolean | undefined> {
    const released = await this.deviceRepository.releaseThingOperation(claim, lifecycle);
    if (released.isFailure()) {
      this.logger.error({
        msg: "Could not release the AWS Thing claim",
        deviceId: claim.device.id,
        error: released.error,
      });
      return;
    }
    return released.value;
  }

  async cleanUp(claim: ThingClaim, remove: boolean): Promise<Result<boolean>> {
    const { device } = claim;
    return tryCatch(async () => {
      if (device.certificateId) {
        await this.deviceRepository.requireThingClaim(claim);
        const revoked = await this.awsPort.setCertificateStatus(device.certificateId, "REVOKED");
        if (revoked.isFailure() && revoked.error.statusCode !== 404) throw revoked.error;
      }

      if (
        device.thingName.length > MAX_THING_NAME_LENGTH ||
        (!device.thingArn && !device.thingLifecycle)
      ) {
        return false;
      }

      const thing = await this.describeOwnedThing(device);
      if (!thing) return false;

      const listed = await this.awsPort.listThingPrincipals(device.thingName);
      if (listed.isFailure()) {
        if (listed.error.statusCode === 404) return false;
        throw listed.error;
      }
      for (const principal of listed.value) {
        await this.deviceRepository.requireThingClaim(claim);
        const detached = await this.awsPort.detachThingPrincipal(device.thingName, principal);
        if (detached.isFailure() && detached.error.statusCode !== 404) throw detached.error;
      }

      if (remove) {
        await this.deviceRepository.requireThingClaim(claim);
        await this.deleteDescribedThing(device.thingName, thing);
      }
      return true;
    });
  }

  async describeOwnedThing(
    device: Pick<IotDeviceDto, "id" | "thingName" | "thingArn">,
    allowLegacy = true,
  ): Promise<DescribedThing | null> {
    const described = await this.awsPort.describeThing(device.thingName);
    if (described.isFailure()) throw described.error;
    const thing = described.value;
    if (!thing) return null;

    const owner = thing.attributes[OWNER_ATTRIBUTE];
    // The ARN is the only evidence available for rows provisioned before the ownership attribute.
    const owned =
      owner === undefined ? allowLegacy && thing.thingArn === device.thingArn : owner === device.id;
    return owned ? thing : null;
  }

  private async deleteDescribedThing(thingName: string, thing: DescribedThing): Promise<void> {
    const deleted = await this.awsPort.deleteThing(thingName, thing.version);
    if (deleted.isFailure() && deleted.error.statusCode !== 404) throw deleted.error;
  }

  private async compensateLateCreate(device: IotDeviceDto): Promise<void> {
    const result = await tryCatch(async () => {
      const { thingName } = device;
      const claimed = await this.deviceRepository.claimLateThingCleanup(device);
      if (claimed.isFailure()) throw claimed.error;
      const token = claimed.value;
      if (!token) return;

      // AWS versions start over when a name is reused. Keep the reservation through DeleteThing.
      try {
        const thing = await this.describeOwnedThing(device, false);
        if (thing) {
          await this.deviceRepository.requireLateThingCleanup(thingName, token);
          await this.deleteDescribedThing(thingName, thing);
        }
      } finally {
        await this.deviceRepository.releaseLateThingCleanup(thingName, token);
      }
    });
    if (result.isFailure()) {
      this.logger.error({
        msg: "Could not clean up a late AWS Thing",
        deviceId: device.id,
        error: result.error,
      });
    }
  }

  private async attachMobileIdentity(claim: ThingClaim, userId: string): Promise<void> {
    const thingName = claim.device.thingName;
    const identity = await this.awsPort.getCognitoIdentityId(userId);
    if (identity.isFailure()) {
      this.logger.warn({
        msg: "Could not resolve Cognito identity",
        thingName,
        errorCode: identity.error.code,
      });
      return;
    }

    await this.deviceRepository.requireThingClaim(claim);
    const attached = await this.awsPort.attachThingPrincipal(thingName, identity.value);
    if (attached.isFailure()) {
      this.logger.warn({
        msg: "Could not attach Cognito identity",
        thingName,
        errorCode: attached.error.code,
      });
    }
  }
}
