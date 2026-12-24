import { Inject, Injectable } from "@nestjs/common";

import { zDeviceActionFailure } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import type { DeviceActionFailure } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import { and, desc, deviceActions, eq, profiles, sql } from "@repo/database";
import type { DatabaseInstance, SQL } from "@repo/database";

import { Result, tryCatch } from "../../../common/utils/fp-utils";
import {
  getAnonymizedFirstName,
  getAnonymizedLastName,
} from "../../../common/utils/profile-anonymization";
import { zStoredDeviceActionWrite } from "../models/iot-device-action.model";
import type {
  DeviceActionDto,
  DeviceActionPageQuery,
  FinishActionDto,
  StartFlashDto,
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
  async startFlash(dto: StartFlashDto): Promise<Result<DeviceActionDto>> {
    return tryCatch(async () => {
      const [inserted] = await this.database
        .insert(deviceActions)
        .values({ ...dto, kind: "flash", channel: "bench" })
        .returning({ id: deviceActions.id });

      const rows = await this.selectWithName().where(eq(deviceActions.id, inserted.id));
      return this.parseAction(rows[0]);
    });
  }

  async findFlash(deviceId: string, flashId: string): Promise<Result<DeviceActionDto | null>> {
    return tryCatch(async () => {
      const rows = await this.selectWithName().where(
        and(
          eq(deviceActions.id, flashId),
          eq(deviceActions.deviceId, deviceId),
          eq(deviceActions.kind, "flash"),
        ),
      );
      return rows.length > 0 ? this.parseAction(rows[0]) : null;
    });
  }

  /** Only a started row is finished, so a second report never rewrites the first. Null when it was not started. */
  async finish(actionId: string, result: FinishActionDto): Promise<Result<DeviceActionDto | null>> {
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
      return this.parseAction(rows[0]);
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

      return { items: rows.map((row) => this.parseAction(row)), totalCount: countRow.count };
    });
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
  private parseAction({ action, firstName, lastName }: DeviceActionRow): DeviceActionDto {
    const { performedBy, written, failure, kind, ...rest } = action;

    return {
      ...rest,
      ...zStoredDeviceActionWrite.parse({ kind, written }),
      performedBy: { id: performedBy, name: `${firstName} ${lastName}` },
      failure: failure == null ? null : zDeviceActionFailure.parse(failure),
    };
  }
}
