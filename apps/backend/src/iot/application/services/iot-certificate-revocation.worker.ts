import { Inject, Injectable, Logger } from "@nestjs/common";
import { Interval } from "@nestjs/schedule";

import { and, eq, inArray, iotCertificateRevocations, lte, sql } from "@repo/database";
import type { DatabaseInstance, Transaction } from "@repo/database";

import { tryCatch } from "../../../common/utils/fp-utils.ts";
import { AWS_PORT } from "../../core/ports/aws.port.ts";
import type { AwsPort } from "../../core/ports/aws.port.ts";
import { DeviceThingService } from "./device-thing.ts";

type Revocation = typeof iotCertificateRevocations.$inferInsert;

@Injectable()
export class IotCertificateRevocationWorker {
  private readonly logger = new Logger(IotCertificateRevocationWorker.name);

  constructor(
    @Inject("DATABASE") private readonly database: DatabaseInstance,
    @Inject(AWS_PORT) private readonly aws: AwsPort,
    private readonly things: DeviceThingService,
  ) {}

  async owe(tx: Transaction, certificate: Revocation): Promise<void> {
    await tx.insert(iotCertificateRevocations).values(certificate);
  }

  @Interval("iot-certificate-revocations", 15_000)
  async drainOnSchedule(): Promise<void> {
    await this.drain();
  }

  async drain(certificateId?: string): Promise<void> {
    const queue = iotCertificateRevocations;
    const result = await tryCatch(async () => {
      const due = this.database
        .select({ id: queue.certificateId })
        .from(queue)
        .where(
          and(
            lte(queue.retryAt, sql`now()`),
            certificateId === undefined ? undefined : eq(queue.certificateId, certificateId),
          ),
        )
        .orderBy(queue.retryAt, queue.certificateId)
        .limit(10)
        .for("update", { skipLocked: true });

      const claimed = await this.database
        .update(queue)
        .set({ retryAt: sql`now() + interval '1 minute'` })
        .where(inArray(queue.certificateId, due))
        .returning();

      await Promise.all(claimed.map((row) => this.revoke(row)));
    });
    if (result.isFailure()) {
      this.logger.error({ msg: "IoT certificate revocation will be retried", error: result.error });
    }
  }

  private async revoke({
    certificateId,
    certificateArn,
    deviceId,
    thingName,
    thingArn,
  }: typeof iotCertificateRevocations.$inferSelect): Promise<void> {
    const revoked = await this.aws.setCertificateStatus(certificateId, "REVOKED");
    if (revoked.isFailure() && revoked.error.statusCode !== 404) throw revoked.error;

    if (await this.things.describeOwnedThing({ id: deviceId, thingName, thingArn })) {
      const detached = await this.aws.detachThingPrincipal(thingName, certificateArn);
      if (detached.isFailure() && detached.error.statusCode !== 404) throw detached.error;
    }

    await this.database
      .delete(iotCertificateRevocations)
      .where(eq(iotCertificateRevocations.certificateId, certificateId));
  }
}
