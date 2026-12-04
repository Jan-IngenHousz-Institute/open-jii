import { Injectable, Inject } from "@nestjs/common";
import { randomUUID } from "node:crypto";

import { canonicalDeviceSerial } from "@repo/api/domains/iot/device-identity";
import type { IotDeviceFilterQuery, IotDeviceRung } from "@repo/api/domains/iot/iot.schema";
import {
  and,
  asc,
  desc,
  deleteResourceGrants,
  eq,
  inArray,
  iotDevices,
  iotThingCleanupClaims,
  getTableColumns,
  isNull,
  gt,
  lte,
  ilike,
  or,
  sql,
  ensurePersonalOrganization,
  experimentDevices,
} from "@repo/database";
import type { DatabaseInstance, DbOrTx, Transaction } from "@repo/database";

import { ErrorCodes } from "../../../common/utils/error-codes.ts";
import { AppError, Result, tryCatch } from "../../../common/utils/fp-utils";
import { escapeLike, ftsMatch, searchScore, tsQuery } from "../../../common/utils/fts";
import {
  accessibleResourceCondition,
  resourceTierExpression,
} from "../../../common/utils/resource-access-scope";
import { lockStaffedResource, seedCreatorControl } from "../../../sharing/core/resource-staffing";
import { CreateIotDeviceDto, IotDeviceDto, UpdateIotDeviceDto } from "../models/iot-device.model";

const { searchVector: _searchVector, ...deviceColumns } = getTableColumns(iotDevices);

type DeviceListingParams = Omit<IotDeviceFilterQuery, "page" | "pageSize"> & { userId: string };

export function deviceRungSql() {
  const status = sql`${iotDevices}.${sql.identifier(iotDevices.status.name)}`;
  const deviceId = sql`${iotDevices}.${sql.identifier(iotDevices.id.name)}`;
  const boundDeviceId = sql`${experimentDevices}.${sql.identifier(experimentDevices.deviceId.name)}`;
  return sql<IotDeviceRung>`case when ${status} = 'active' then
    (case when exists (select 1 from ${experimentDevices}
      where ${boundDeviceId} = ${deviceId})
      then 'onboarded' else 'provisioned' end)
    else ${status}::text end`;
}

const THING_LEASE_MS = 2 * 60_000;
// CreateThing followed by group attachment can spend two AWS request deadlines.
const THING_AWS_BUDGET_MS = 25_000;

export type ThingOperation = "provisioning" | "deleting" | "retiring";

export interface ThingClaim {
  device: IotDeviceDto;
  token: string;
}

export function thingOperationInProgress() {
  return AppError.conflict(
    "A device operation is in progress. Try again shortly.",
    ErrorCodes.IOT_DEVICE_OPERATION_IN_PROGRESS,
  );
}

@Injectable()
export class IotDeviceRepository {
  constructor(
    @Inject("DATABASE")
    private readonly database: DatabaseInstance,
  ) {}

  private buildListing({ userId, search, status, family, sort }: DeviceListingParams) {
    const term = search?.trim();
    const like = term ? `%${escapeLike(term)}%` : undefined;
    const canonical = term ? canonicalDeviceSerial(term) : undefined;
    const where = and(
      this.visibleCondition(userId),
      like
        ? or(
            ilike(iotDevices.name, like),
            ilike(iotDevices.serialNumber, like),
            canonical !== undefined && canonical !== term
              ? eq(iotDevices.serialNumber, canonical)
              : undefined,
          )
        : undefined,
      family?.length ? inArray(iotDevices.deviceType, family) : undefined,
      status?.length ? inArray(deviceRungSql(), status) : undefined,
    );
    const rung = deviceRungSql();
    const fields = {
      name: sql`coalesce(${iotDevices.name}, ${iotDevices.serialNumber})`,
      status: sql`case ${rung} when 'registered' then 0 when 'provisioned' then 1
        when 'onboarded' then 2 when 'revoked' then 3 when 'retired' then 4 end`,
      family: sql`${iotDevices.deviceType}::text`,
      registered: iotDevices.createdAt,
    };
    const orderBy = [
      ...(sort?.length
        ? sort.map(
            ({ field, direction }) =>
              sql`${direction === "asc" ? asc(fields[field]) : desc(fields[field])} nulls last`,
          )
        : [sql`${desc(iotDevices.createdAt)} nulls last`]),
      asc(iotDevices.id),
    ];
    return { where, orderBy };
  }

  async findAll(params: DeviceListingParams): Promise<Result<IotDeviceDto[]>> {
    return tryCatch(async () => {
      const { where, orderBy } = this.buildListing(params);
      return this.database
        .select(deviceColumns)
        .from(iotDevices)
        .where(where)
        .orderBy(...orderBy);
    });
  }

  async findPage(params: DeviceListingParams, page: number, pageSize: number) {
    return tryCatch(async () => {
      const { where, orderBy } = this.buildListing(params);
      const countsWhere = this.buildListing({ ...params, status: undefined }).where;
      const rung = deviceRungSql();
      const [items, counts] = await Promise.all([
        this.database
          .select(deviceColumns)
          .from(iotDevices)
          .where(where)
          .orderBy(...orderBy)
          .limit(pageSize)
          .offset((page - 1) * pageSize),
        this.database
          .select({ rung, count: sql<number>`count(*)::int` })
          .from(iotDevices)
          .where(countsWhere)
          .groupBy(sql`1`),
      ]);
      const statusCounts: Record<IotDeviceRung, number> = {
        registered: 0,
        provisioned: 0,
        onboarded: 0,
        revoked: 0,
        retired: 0,
      };
      for (const { rung, count } of counts) statusCounts[rung] = count;
      const totalCount = counts.reduce(
        (total, { rung, count }) =>
          total + (!params.status?.length || params.status.includes(rung) ? count : 0),
        0,
      );
      return { items, totalCount, statusCounts };
    });
  }

  /** Runs `work` as one transaction, so a write and the copy it owes land together or not at all. */
  async transaction<T>(work: (tx: Transaction) => Promise<T>): Promise<Result<T>> {
    return tryCatch(() => this.database.transaction(work));
  }

  async create(
    tx: DbOrTx,
    createIotDeviceDto: CreateIotDeviceDto,
    userId: string,
    targetOrganizationId?: string | null,
  ): Promise<IotDeviceDto> {
    // Own the device with the requested org, falling back to the creator's
    // personal org so there is never an org-less device.
    const organizationId =
      targetOrganizationId ?? (await ensurePersonalOrganization(tx, { id: userId }));

    const [device] = await tx
      .insert(iotDevices)
      .values({
        ...createIotDeviceDto,
        serialNumber: canonicalDeviceSerial(createIotDeviceDto.serialNumber),
        createdBy: userId,
        organizationId,
      })
      .returning(deviceColumns);

    // A plain org `member` may register a device but is read-only, so without a
    // grant they could not manage certificates on the device they just added.
    await seedCreatorControl(tx, "device", device.id, organizationId, userId);

    return device;
  }

  /**
   * Devices the caller may read, across organizations or within one organization.
   *
   * Organization membership and grants determine access to organization-owned devices.
   * Legacy rows without an organization remain accessible to their creator.
   *
   * The predicate's public arm is unreachable for devices. `zPublishableResourceType`
   * excludes them, so a non-member sees an organization-owned device only through a grant.
   */
  async listAccessible(
    userId: string,
    options?: { organizationId?: string },
  ): Promise<Result<IotDeviceDto[]>> {
    return tryCatch(async () => {
      const visible = this.visibleCondition(userId);
      const organizationId = options?.organizationId;
      return this.database
        .select(deviceColumns)
        .from(iotDevices)
        .where(
          organizationId ? and(eq(iotDevices.organizationId, organizationId), visible) : visible,
        )
        .orderBy(desc(iotDevices.createdAt));
    });
  }

  async search(
    query: string,
    userId: string,
    limit: number,
  ): Promise<
    Result<
      {
        id: string;
        name: string;
        description: string | null;
        deviceType: IotDeviceDto["deviceType"];
        score: number;
      }[]
    >
  > {
    return tryCatch(async () => {
      const name = sql<string>`coalesce(${iotDevices.name}, ${iotDevices.serialNumber})`;
      const rank = sql<number>`(ts_rank(${iotDevices.searchVector}, ${tsQuery(query)}) + 0.3 * GREATEST(similarity(${name}, ${query}), similarity(${iotDevices.serialNumber}, ${query})))`;
      const score = searchScore(
        rank,
        resourceTierExpression({
          database: this.database,
          resourceType: "device",
          resourceIdColumn: iotDevices.id,
          organizationIdColumn: iotDevices.organizationId,
          createdByColumn: iotDevices.createdBy,
          userId,
        }),
      );
      const rows = await this.database
        .select({
          id: iotDevices.id,
          name: iotDevices.name,
          serialNumber: iotDevices.serialNumber,
          deviceType: iotDevices.deviceType,
          score,
        })
        .from(iotDevices)
        .where(
          and(
            this.visibleCondition(userId),
            or(
              ftsMatch(iotDevices.searchVector, name, query),
              ilike(iotDevices.serialNumber, `%${escapeLike(query)}%`),
              eq(iotDevices.serialNumber, canonicalDeviceSerial(query)),
            ),
          ),
        )
        .orderBy(desc(score), iotDevices.id)
        .limit(limit);

      return rows.map(({ serialNumber, name, score, ...row }) => ({
        ...row,
        name: name ?? serialNumber,
        description: name !== null ? serialNumber : null,
        score: Number(score),
      }));
    });
  }

  private visibleCondition(userId: string) {
    const scope = accessibleResourceCondition({
      database: this.database,
      resourceType: "device",
      resourceIdColumn: iotDevices.id,
      organizationIdColumn: iotDevices.organizationId,
      visibilityColumn: iotDevices.visibility,
      userId,
    });
    // Legacy devices may have no owning organization, so their creators retain access
    // through this fallback. New mobile self-registrations belong to the creator's
    // personal organization. Once a device has an organization, access follows its
    // membership and grants rather than authorship.
    return or(and(isNull(iotDevices.organizationId), eq(iotDevices.createdBy, userId)), scope);
  }

  // Loads a device without owner-scoping. Authorization is enforced upstream by
  // the @CanAccess guard (org role / grant / public), so org-based access works.
  async findById(deviceId: string): Promise<Result<IotDeviceDto | null>> {
    return tryCatch(async () => (await this.deviceById(this.database, deviceId))[0] ?? null);
  }

  async findByIdForUpdate(tx: Transaction, deviceId: string): Promise<IotDeviceDto | null> {
    const devices = await this.deviceById(tx, deviceId).for("update");
    return devices.length === 0 ? null : devices[0];
  }

  async claimThingOperation(
    tx: Transaction,
    device: IotDeviceDto,
    operation: ThingOperation,
  ): Promise<ThingClaim> {
    await this.lockThingName(tx, device.thingName);
    const cleanup = await tx
      .select({ token: iotThingCleanupClaims.token })
      .from(iotThingCleanupClaims)
      .where(
        and(
          eq(iotThingCleanupClaims.thingName, device.thingName),
          gt(iotThingCleanupClaims.expiresAt, sql`clock_timestamp()`),
        ),
      );
    if (cleanup.length > 0) {
      throw thingOperationInProgress();
    }

    if (
      operation !== "deleting" &&
      (device.thingLifecycle === "deleting" || device.thingLifecycle === "delete_pending")
    ) {
      throw thingOperationInProgress();
    }

    const token = randomUUID();
    const claimed = await tx
      .update(iotDevices)
      .set({
        thingClaimToken: token,
        thingClaimExpiresAt: sql`clock_timestamp() + ${THING_LEASE_MS} * interval '1 millisecond'`,
        thingLifecycle:
          operation === "deleting" || (operation === "provisioning" && !device.thingArn)
            ? operation
            : device.thingLifecycle,
      })
      .where(
        and(
          eq(iotDevices.id, device.id),
          or(
            isNull(iotDevices.thingClaimExpiresAt),
            lte(iotDevices.thingClaimExpiresAt, sql`clock_timestamp()`),
          ),
        ),
      )
      .returning({ id: iotDevices.id });
    if (claimed.length === 0) throw thingOperationInProgress();
    return { device, token };
  }

  private async lockThingName(tx: Transaction, thingName: string): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended('iot-thing:' || ${thingName}, 0))`,
    );
  }

  async claimLateThingCleanup(device: IotDeviceDto): Promise<Result<string | null>> {
    return this.transaction(async (tx) => {
      await this.lockThingName(tx, device.thingName);
      const devices = await tx
        .select({
          id: iotDevices.id,
          status: iotDevices.status,
          thingArn: iotDevices.thingArn,
          thingLifecycle: iotDevices.thingLifecycle,
          claimIsLive: sql<boolean>`${iotDevices.thingClaimExpiresAt} > clock_timestamp()`,
        })
        .from(iotDevices)
        .where(eq(iotDevices.thingName, device.thingName));
      const current = devices.at(0);
      if (current?.id === device.id) {
        // A new claim on the same row can adopt the idempotently created Thing.
        if (
          current.thingLifecycle !== "deleting" &&
          current.thingLifecycle !== "delete_pending" &&
          (current.status !== "retired" || current.thingArn)
        )
          return null;
      } else if (current?.claimIsLive) {
        return null;
      }

      const token = randomUUID();
      const expiresAt = sql`clock_timestamp() + ${THING_LEASE_MS} * interval '1 millisecond'`;
      const claimed = await tx
        .insert(iotThingCleanupClaims)
        .values({ thingName: device.thingName, token, expiresAt })
        .onConflictDoUpdate({
          target: iotThingCleanupClaims.thingName,
          set: { token, expiresAt },
          setWhere: lte(iotThingCleanupClaims.expiresAt, sql`clock_timestamp()`),
        })
        .returning({ token: iotThingCleanupClaims.token });
      return claimed.at(0)?.token ?? null;
    });
  }

  async requireLateThingCleanup(thingName: string, token: string): Promise<void> {
    const claims = await this.database
      .select({ token: iotThingCleanupClaims.token })
      .from(iotThingCleanupClaims)
      .where(
        and(
          eq(iotThingCleanupClaims.thingName, thingName),
          eq(iotThingCleanupClaims.token, token),
          gt(
            iotThingCleanupClaims.expiresAt,
            sql`clock_timestamp() + ${THING_AWS_BUDGET_MS} * interval '1 millisecond'`,
          ),
        ),
      );
    if (claims.length === 0) throw thingOperationInProgress();
  }

  async releaseLateThingCleanup(thingName: string, token: string): Promise<void> {
    await this.database
      .delete(iotThingCleanupClaims)
      .where(
        and(eq(iotThingCleanupClaims.thingName, thingName), eq(iotThingCleanupClaims.token, token)),
      );
  }

  private liveClaim(claim: ThingClaim, budgetMs = 0) {
    return and(
      eq(iotDevices.id, claim.device.id),
      eq(iotDevices.thingClaimToken, claim.token),
      gt(
        iotDevices.thingClaimExpiresAt,
        sql`clock_timestamp() + ${budgetMs} * interval '1 millisecond'`,
      ),
    );
  }

  async requireThingClaim(claim: ThingClaim): Promise<void> {
    const rows = await this.database
      .select({ id: iotDevices.id })
      .from(iotDevices)
      .where(this.liveClaim(claim, THING_AWS_BUDGET_MS));
    if (rows.length === 0) throw thingOperationInProgress();
  }

  async finishThingOperation(
    tx: Transaction,
    claim: ThingClaim,
    patch: UpdateIotDeviceDto,
  ): Promise<IotDeviceDto> {
    const devices = await tx
      .update(iotDevices)
      .set({ ...patch, thingClaimToken: null, thingClaimExpiresAt: null })
      .where(this.liveClaim(claim))
      .returning(deviceColumns);
    const device = devices.at(0);
    if (!device) throw thingOperationInProgress();
    return device;
  }

  async releaseThingOperation(
    claim: ThingClaim,
    thingLifecycle: IotDeviceDto["thingLifecycle"],
  ): Promise<Result<boolean>> {
    return tryCatch(async () => {
      const rows = await this.database
        .update(iotDevices)
        .set({ thingLifecycle, thingClaimToken: null, thingClaimExpiresAt: null })
        .where(and(eq(iotDevices.id, claim.device.id), eq(iotDevices.thingClaimToken, claim.token)))
        .returning({ id: iotDevices.id });
      return rows.length > 0;
    });
  }

  private deviceById(db: DbOrTx, deviceId: string) {
    return db.select(deviceColumns).from(iotDevices).where(eq(iotDevices.id, deviceId)).limit(1);
  }

  async findBySerialNumber(serialNumber: string): Promise<Result<IotDeviceDto | null>> {
    return tryCatch(async () => {
      const results = await this.database
        .select(deviceColumns)
        .from(iotDevices)
        .where(eq(iotDevices.serialNumber, canonicalDeviceSerial(serialNumber)))
        .limit(1);
      return results.length === 0 ? null : results[0];
    });
  }

  // Not owner-scoped: an experiment's publishers resolve to their registry rows
  // by the thing names they authenticated as, whoever owns the devices.
  async findByThingNames(thingNames: string[]): Promise<Result<IotDeviceDto[]>> {
    return tryCatch(async () => {
      if (thingNames.length === 0) {
        return [];
      }
      const results = await this.database
        .select(deviceColumns)
        .from(iotDevices)
        .where(inArray(iotDevices.thingName, thingNames));
      return results;
    });
  }

  /**
   * Set the name only while it is still NULL, atomically: a concurrent rename
   * between read and write must win over a device-model fill.
   */
  async fillNameIfMissing(deviceId: string, name: string): Promise<Result<IotDeviceDto | null>> {
    return tryCatch(async () => {
      const results = await this.database
        .update(iotDevices)
        .set({ name })
        .where(and(eq(iotDevices.id, deviceId), isNull(iotDevices.name)))
        .returning(deviceColumns);
      return results.length === 0 ? null : results[0];
    });
  }

  async saveCertificate(
    tx: Transaction,
    deviceId: string,
    certificate: { certificateId: string; certificateArn: string },
    expected?: Pick<IotDeviceDto, "certificateId" | "status">,
  ): Promise<IotDeviceDto | null> {
    const { certificateId, certificateArn } = certificate;
    return this.updateCertificate(
      tx,
      deviceId,
      { certificateId, certificateArn, status: "active" },
      expected,
    );
  }

  async revokeCertificate(
    tx: Transaction,
    device: Pick<IotDeviceDto, "id" | "certificateId" | "status">,
  ): Promise<IotDeviceDto | null> {
    return this.updateCertificate(
      tx,
      device.id,
      { certificateId: null, certificateArn: null, status: "revoked" },
      device,
    );
  }

  private async updateCertificate(
    tx: Transaction,
    deviceId: string,
    patch: Pick<UpdateIotDeviceDto, "certificateId" | "certificateArn" | "status">,
    expected?: Pick<IotDeviceDto, "certificateId" | "status">,
  ): Promise<IotDeviceDto | null> {
    const device = await this.findByIdForUpdate(tx, deviceId);
    if (!device) {
      return null;
    }
    if (
      (device.thingClaimExpiresAt && device.thingClaimExpiresAt.getTime() > Date.now()) ||
      device.thingLifecycle === "deleting" ||
      device.thingLifecycle === "delete_pending" ||
      (expected &&
        (device.certificateId !== expected.certificateId || device.status !== expected.status))
    ) {
      throw thingOperationInProgress();
    }
    return this.update(tx, deviceId, patch);
  }

  async update(
    tx: DbOrTx,
    deviceId: string,
    patch: UpdateIotDeviceDto,
  ): Promise<IotDeviceDto | null> {
    const results = await tx
      .update(iotDevices)
      .set(patch)
      .where(eq(iotDevices.id, deviceId))
      .returning(deviceColumns);
    return results.length === 0 ? null : results[0];
  }

  /**
   * Grants are polymorphic (no FK cascade), so they need cleaning by hand. Run it inside
   * `transaction`, or a failure here strips access while the API reports failure.
   */
  async delete(tx: DbOrTx, deviceId: string, claim?: ThingClaim): Promise<IotDeviceDto[]> {
    await lockStaffedResource(tx, "device", deviceId, "update");

    await deleteResourceGrants(tx, "device", deviceId);

    const removed = await tx
      .delete(iotDevices)
      .where(claim ? this.liveClaim(claim) : eq(iotDevices.id, deviceId))
      .returning(deviceColumns);
    if (claim && removed.length === 0) throw thingOperationInProgress();
    return removed;
  }
}
