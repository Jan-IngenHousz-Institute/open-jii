import { Inject, Injectable } from "@nestjs/common";
import type { z } from "zod";

import { zDeviceActionFailure } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import type { DeviceActionFailure } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import {
  and,
  desc,
  deviceActions,
  deviceGroupMembers,
  eq,
  exists,
  experimentDevices,
  experiments,
  inArray,
  iotDevices,
  or,
  profiles,
  sql,
} from "@repo/database";
import type { DatabaseInstance, SQL } from "@repo/database";

import { Result, tryCatch } from "../../../common/utils/fp-utils";
import {
  getAnonymizedFirstName,
  getAnonymizedLastName,
} from "../../../common/utils/profile-anonymization";
import { readingResourceCondition } from "../../../common/utils/resource-access-scope";
import { resourceColumns } from "../../../common/utils/search-listing";
import {
  zCredentialsWrite,
  zFlashWrite,
  zStoredDeviceActionSummary,
  zStoredDeviceActionWrite,
} from "../models/iot-device-action.model";
import type {
  CredentialsActionDto,
  DeviceActionDto,
  DeviceActionPageQuery,
  DeviceActionRecordDto,
  FinishActionDto,
  FlashActionDto,
  LatestDeviceActionDto,
  StartCredentialsWriteDto,
  StartFlashDto,
  StoredDeviceActionWrite,
} from "../models/iot-device-action.model";

interface DeviceActionRow {
  action: typeof deviceActions.$inferSelect;
  firstName: string;
  lastName: string;
}

@Injectable()
export class IotDeviceActionRepository {
  constructor(
    @Inject("DATABASE")
    private readonly database: DatabaseInstance,
  ) {}

  /** A flash at a bench is recorded before the unit is touched, so its row starts unfinished. */
  async startFlash(dto: StartFlashDto): Promise<Result<FlashActionDto>> {
    return tryCatch(() => this.insertStarted({ ...dto, kind: "flash" }, zFlashWrite));
  }

  /** Started once the image exists, and finished once the bench knows whether it is on the unit. */
  async startCredentialsWrite(
    dto: StartCredentialsWriteDto,
  ): Promise<Result<CredentialsActionDto>> {
    return tryCatch(() => this.insertStarted({ ...dto, kind: "credentials" }, zCredentialsWrite));
  }

  async findFlash(deviceId: string, flashId: string): Promise<Result<FlashActionDto | null>> {
    return tryCatch(() => this.findOfKind(deviceId, flashId, "flash", zFlashWrite));
  }

  async findCredentialsWrite(
    deviceId: string,
    writeId: string,
  ): Promise<Result<CredentialsActionDto | null>> {
    return tryCatch(() => this.findOfKind(deviceId, writeId, "credentials", zCredentialsWrite));
  }

  /**
   * The devices among `deviceIds` whose latest credentials write has not succeeded and carried
   * the certificate the device holds. Credentials issued for download write no row and replace
   * the certificate, so a device holding downloaded credentials is never among them.
   */
  async findCredentialsNotOnUnit(deviceIds: readonly string[]): Promise<Result<Set<string>>> {
    return tryCatch(async () => {
      const latest = await this.database
        .selectDistinctOn([deviceActions.deviceId], {
          deviceId: deviceActions.deviceId,
          outcome: deviceActions.outcome,
          writtenCertificateId: sql<string | null>`${deviceActions.written}->>'certificateId'`,
          certificateId: iotDevices.certificateId,
        })
        .from(deviceActions)
        .innerJoin(iotDevices, eq(iotDevices.id, deviceActions.deviceId))
        .where(
          and(
            inArray(deviceActions.deviceId, [...deviceIds]),
            eq(deviceActions.kind, "credentials"),
          ),
        )
        .orderBy(deviceActions.deviceId, desc(deviceActions.startedAt), desc(deviceActions.id));

      const isNotOnUnit = (row: (typeof latest)[number]) =>
        row.outcome !== "succeeded" &&
        row.writtenCertificateId !== null &&
        row.writtenCertificateId === row.certificateId;

      return new Set(latest.filter(isNotOnUnit).map((row) => row.deviceId));
    });
  }

  /** Only a started row is finished, so a second report never rewrites the first. Null when it was not started. */
  async finish<Write extends StoredDeviceActionWrite>(
    actionId: string,
    result: FinishActionDto,
    write: z.ZodType<Write>,
  ): Promise<Result<(DeviceActionRecordDto & Write) | null>> {
    return tryCatch(async () => {
      const finished = await this.database
        .update(deviceActions)
        .set({
          outcome: result.outcome,
          failure: result.failure === null ? null : this.storable(result.failure),
          finishedAt: sql`(now() AT TIME ZONE 'UTC')`,
        })
        .where(and(eq(deviceActions.id, actionId), eq(deviceActions.outcome, "started")))
        .returning({ id: deviceActions.id });
      if (finished.length === 0) {
        return null;
      }

      const rows = await this.selectWithName().where(eq(deviceActions.id, actionId));
      return this.parseAction(rows[0], write);
    });
  }

  /** Newest first, with the total counted separately so an out-of-range page still reports it. */
  async findPage(
    deviceId: string,
    query: DeviceActionPageQuery,
  ): Promise<Result<{ items: DeviceActionDto[]; totalCount: number }>> {
    return tryCatch(async () => {
      const where = this.pageCondition(deviceId, query);

      const [countRow] = await this.database
        .select({ count: sql<number>`count(*)::int` })
        .from(deviceActions)
        .where(where);

      const rows = await this.selectWithName()
        .where(where)
        .orderBy(desc(deviceActions.startedAt), desc(deviceActions.id))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize);

      return {
        items: rows.map((row): DeviceActionDto => this.parseAction(row, zStoredDeviceActionWrite)),
        totalCount: countRow.count,
      };
    });
  }

  /**
   * The latest action of each member of the group, of any kind, for the members whose device
   * the person may read. A member without an action has no entry.
   */
  async findLatestOfGroup(
    groupId: string,
    userId: string,
  ): Promise<Result<LatestDeviceActionDto[]>> {
    return tryCatch(async () => {
      const latest = this.database
        .select({
          kind: deviceActions.kind,
          written: deviceActions.written,
          outcome: deviceActions.outcome,
          failure: deviceActions.failure,
          startedAt: deviceActions.startedAt,
        })
        .from(deviceActions)
        .where(eq(deviceActions.deviceId, iotDevices.id))
        .orderBy(desc(deviceActions.startedAt), desc(deviceActions.id))
        .limit(1)
        .as("latest");

      const rows = await this.database
        .select({
          deviceId: iotDevices.id,
          kind: latest.kind,
          written: latest.written,
          outcome: latest.outcome,
          failure: latest.failure,
          startedAt: latest.startedAt,
        })
        .from(deviceGroupMembers)
        .innerJoin(iotDevices, eq(iotDevices.id, deviceGroupMembers.deviceId))
        .crossJoinLateral(latest)
        .where(and(eq(deviceGroupMembers.groupId, groupId), this.readableCondition(userId)))
        .orderBy(desc(deviceGroupMembers.createdAt), deviceGroupMembers.deviceId);

      return rows.map(({ deviceId, kind, written, outcome, failure, startedAt }) => ({
        deviceId,
        outcome,
        failure: this.parseFailure(failure),
        startedAt,
        ...zStoredDeviceActionSummary.parse({ kind, written }),
      }));
    });
  }

  /**
   * The devices `can(read)` admits, one arm for each of its paths: a role or grant on the
   * device, one on an experiment it is bound to, never through that experiment being public,
   * and the device being public itself.
   */
  private readableCondition(userId: string): SQL | undefined {
    const boundToReadableExperiment = this.database
      .select({ id: experimentDevices.experimentId })
      .from(experimentDevices)
      .innerJoin(experiments, eq(experiments.id, experimentDevices.experimentId))
      .where(
        and(
          eq(experimentDevices.deviceId, iotDevices.id),
          readingResourceCondition(resourceColumns(this.database, "experiment", userId)),
        ),
      );

    return or(
      readingResourceCondition(resourceColumns(this.database, "device", userId)),
      exists(boundToReadableExperiment),
      eq(iotDevices.visibility, "public"),
    );
  }

  private parseFailure(failure: unknown): DeviceActionFailure | null {
    return failure == null ? null : zDeviceActionFailure.parse(failure);
  }

  /**
   * jsonb cannot hold U+0000, and a line read at the wrong baud rate often carries it.
   * Refusing it would lose the failure as surely as a failed write, so it is dropped.
   */
  private storable(failure: DeviceActionFailure): DeviceActionFailure {
    return {
      step: this.withoutNul(failure.step),
      code: failure.code,
      values: this.recordWithoutNul(failure.values),
      deviceMessage:
        failure.deviceMessage === undefined ? undefined : this.withoutNul(failure.deviceMessage),
    };
  }

  private recordWithoutNul(record: object): Record<string, unknown> {
    return Object.fromEntries(
      Object.entries(record).map(([key, value]) => [
        this.withoutNul(key),
        this.valueWithoutNul(value),
      ]),
    );
  }

  private valueWithoutNul(value: unknown): unknown {
    if (typeof value === "string") {
      return this.withoutNul(value);
    }
    if (Array.isArray(value)) {
      return value.map((entry) => this.valueWithoutNul(entry));
    }
    if (typeof value === "object" && value !== null) {
      return this.recordWithoutNul(value);
    }
    return value;
  }

  private withoutNul(text: string): string {
    return text.replaceAll("\u0000", "");
  }

  private pageCondition(deviceId: string, query: DeviceActionPageQuery): SQL | undefined {
    return and(
      eq(deviceActions.deviceId, deviceId),
      query.kind === undefined ? undefined : eq(deviceActions.kind, query.kind),
    );
  }

  private async insertStarted<Write extends StoredDeviceActionWrite>(
    values: Pick<
      typeof deviceActions.$inferInsert,
      "deviceId" | "performedBy" | "written" | "kind"
    >,
    write: z.ZodType<Write>,
  ): Promise<DeviceActionRecordDto & Write> {
    const [inserted] = await this.database
      .insert(deviceActions)
      .values({ ...values, channel: "bench" })
      .returning({ id: deviceActions.id });

    const rows = await this.selectWithName().where(eq(deviceActions.id, inserted.id));
    return this.parseAction(rows[0], write);
  }

  private async findOfKind<Write extends StoredDeviceActionWrite>(
    deviceId: string,
    actionId: string,
    kind: Write["kind"],
    write: z.ZodType<Write>,
  ): Promise<(DeviceActionRecordDto & Write) | null> {
    const rows = await this.selectWithName().where(
      and(
        eq(deviceActions.id, actionId),
        eq(deviceActions.deviceId, deviceId),
        eq(deviceActions.kind, kind),
      ),
    );
    return rows.length > 0 ? this.parseAction(rows[0], write) : null;
  }

  /** A person's deletion keeps their rows; the profile join is what loses the name. */
  private selectWithName() {
    return this.database
      .select({
        action: deviceActions,
        firstName: getAnonymizedFirstName(),
        lastName: getAnonymizedLastName(),
      })
      .from(deviceActions)
      .leftJoin(profiles, eq(profiles.userId, deviceActions.performedBy));
  }

  /** jsonb columns come back untyped; the contract schemas are the narrowing gate. */
  private parseAction<Write extends StoredDeviceActionWrite>(
    { action, firstName, lastName }: DeviceActionRow,
    write: z.ZodType<Write>,
  ): DeviceActionRecordDto & Write {
    const { performedBy, written, failure, kind, ...rest } = action;
    const record: DeviceActionRecordDto = {
      ...rest,
      performedBy: { id: performedBy, name: `${firstName} ${lastName}` },
      failure: this.parseFailure(failure),
    };

    return { ...record, ...write.parse({ kind, written }) };
  }
}
