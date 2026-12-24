import { Injectable, Inject } from "@nestjs/common";

import type {
  BenchReferenceMark,
  IotDeviceFilterQuery,
  IotDeviceRung,
} from "@repo/api/domains/iot/iot.schema";
import {
  isComparableSerial,
  multispeqAddressHolds,
  normalizedSerial,
  serialSpellings,
} from "@repo/api/domains/iot/iot.schema";
import {
  and,
  asc,
  desc,
  deleteResourceGrants,
  eq,
  inArray,
  iotDevices,
  getTableColumns,
  isNotNull,
  isNull,
  ne,
  or,
  profiles,
  sql,
  ensurePersonalOrganization,
  experimentDevices,
} from "@repo/database";
import type { DatabaseInstance, DbOrTx, Transaction } from "@repo/database";

import { Result, tryCatch } from "../../../common/utils/fp-utils";
import { owningOrganizationNameSql } from "../../../common/utils/owning-organization";
import {
  getAnonymizedFirstName,
  getAnonymizedLastName,
} from "../../../common/utils/profile-anonymization";
import {
  accessibleResourceCondition,
  resourceTierExpression,
} from "../../../common/utils/resource-access-scope";
import { listingOrder, rankedSearch, resourceColumns } from "../../../common/utils/search-listing";
import { lockStaffedResource, seedCreatorControl } from "../../../sharing/core/resource-staffing";
import {
  CreateIotDeviceDto,
  IotDeviceDetailDto,
  IotDeviceDto,
  UpdateIotDeviceDto,
} from "../models/iot-device.model";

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

/** The devices the caller's Devices page lists, as a condition on `iot_devices` in the query. */
export function visibleDeviceCondition(
  database: DatabaseInstance,
  userId: string,
  forSearch = false,
) {
  const scope = accessibleResourceCondition(resourceColumns(database, "device", userId, forSearch));
  // Legacy devices may have no owning organization, so their creators retain access
  // through this fallback. New mobile self-registrations belong to the creator's
  // personal organization. Once a device has an organization, access follows its
  // membership and grants rather than authorship.
  return or(and(isNull(iotDevices.organizationId), eq(iotDevices.createdBy, userId)), scope);
}

@Injectable()
export class IotDeviceRepository {
  constructor(
    @Inject("DATABASE")
    private readonly database: DatabaseInstance,
  ) {}

  listing({ userId, search, status, family, benchReference, sort }: DeviceListingParams) {
    const term = search?.trim();
    const name = sql<string>`coalesce(${iotDevices.name}, ${iotDevices.serialNumber})`;
    const tier = term
      ? resourceTierExpression(resourceColumns(this.database, "device", userId, true))
      : undefined;
    const ranked = rankedSearch(
      { name, serialNumber: iotDevices.serialNumber, searchVector: iotDevices.searchVector },
      term,
      tier,
    );
    // Status counts cover all matching devices so a filter cannot hide the other rungs.
    const countsWhere = and(
      visibleDeviceCondition(this.database, userId, !!term),
      ranked.match,
      family?.length ? inArray(iotDevices.deviceType, family) : undefined,
      this.benchReferenceCondition(benchReference),
    );
    const rung = deviceRungSql();
    const where = and(countsWhere, status?.length ? inArray(rung, status) : undefined);
    const orderBy = listingOrder(
      iotDevices.id,
      ranked,
      sort,
      {
        name,
        status: sql`case ${rung} when 'registered' then 0 when 'provisioned' then 1
        when 'onboarded' then 2 when 'revoked' then 3 when 'retired' then 4 end`,
        family: sql`${iotDevices.deviceType}::text`,
        registered: iotDevices.createdAt,
      },
      ...(sort?.length ? [] : [sql`${desc(iotDevices.createdAt)} nulls last`]),
    );
    return {
      rows: this.database
        .select({
          device: deviceColumns,
          organizationName: owningOrganizationNameSql("iot_devices").as("organization_name"),
          score: ranked.score,
        })
        .from(iotDevices)
        .where(where)
        .orderBy(...orderBy),
      counts: () =>
        this.database
          .select({ rung, count: sql<number>`count(*)::int` })
          .from(iotDevices)
          .where(countsWhere)
          .groupBy(sql`1`),
    };
  }

  async findAll(params: DeviceListingParams): Promise<Result<IotDeviceDto[]>> {
    return tryCatch(async () =>
      (await this.listing(params).rows).map(({ device, organizationName }) => ({
        ...device,
        organizationName,
      })),
    );
  }

  async findPage(params: DeviceListingParams, page: number, pageSize: number) {
    return tryCatch(async () => {
      const listing = this.listing(params);
      const [rows, counts] = await Promise.all([
        listing.rows.limit(pageSize).offset((page - 1) * pageSize),
        listing.counts(),
      ]);
      const items = rows.map(({ device, organizationName }) => ({ ...device, organizationName }));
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
      .values({ ...createIotDeviceDto, createdBy: userId, organizationId })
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
      const visible = visibleDeviceCondition(this.database, userId);
      const organizationId = options?.organizationId;
      return this.database
        .select({ ...deviceColumns, organizationName: owningOrganizationNameSql("iot_devices") })
        .from(iotDevices)
        .where(
          organizationId ? and(eq(iotDevices.organizationId, organizationId), visible) : visible,
        )
        .orderBy(desc(iotDevices.createdAt));
    });
  }

  private benchReferenceCondition(marks: BenchReferenceMark[] | undefined) {
    const isOneMarkPicked = marks?.length === 1;
    if (!isOneMarkPicked) {
      return undefined;
    }

    return marks[0] === "marked"
      ? isNotNull(iotDevices.benchReferenceAt)
      : isNull(iotDevices.benchReferenceAt);
  }

  // Loads a device without owner-scoping. Authorization is enforced upstream by
  // the @CanAccess guard (org role / grant / public), so org-based access works.
  async findById(deviceId: string): Promise<Result<IotDeviceDto | null>> {
    return tryCatch(async () => {
      const results = await this.database
        .select({ ...deviceColumns, organizationName: owningOrganizationNameSql("iot_devices") })
        .from(iotDevices)
        .where(eq(iotDevices.id, deviceId))
        .limit(1);
      return results.length === 0 ? null : results[0];
    });
  }

  /** The device with its organization's name and whoever marked it as a bench reference, anonymized as on every read. */
  async findDetailById(deviceId: string): Promise<Result<IotDeviceDetailDto | null>> {
    return tryCatch(async () => {
      const results = await this.database
        .select({
          device: deviceColumns,
          organizationName: owningOrganizationNameSql("iot_devices"),
          firstName: getAnonymizedFirstName(),
          lastName: getAnonymizedLastName(),
        })
        .from(iotDevices)
        .leftJoin(profiles, eq(iotDevices.benchReferenceBy, profiles.userId))
        .where(eq(iotDevices.id, deviceId))
        .limit(1);
      if (results.length === 0) {
        return null;
      }

      // An unmarked device joins no profile, which the anonymized name reads as "Unknown User".
      const { device, organizationName, firstName, lastName } = results[0];
      const isMarked = device.benchReferenceBy !== null;
      return {
        ...device,
        organizationName,
        benchReferenceByName:
          isMarked && firstName && lastName ? `${firstName} ${lastName}` : undefined,
      };
    });
  }

  async findBySerialNumber(serialNumber: string): Promise<Result<IotDeviceDto | null>> {
    return tryCatch(async () => {
      const results = await this.database
        .select(deviceColumns)
        .from(iotDevices)
        .where(eq(iotDevices.serialNumber, serialNumber))
        .limit(1);
      return results.length === 0 ? null : results[0];
    });
  }

  /**
   * A unit by its family and serial, among the devices the caller can see. Serials compare as
   * `serialsMatch` does: letters and digits only, case ignored, an Ambit's address in either byte
   * order. Until serials are unique per family more than one row can match; the one stored exactly
   * as asked wins, then one in the byte order asked, then the oldest.
   */
  async findVisibleByFamilyAndSerial(
    userId: string,
    deviceType: IotDeviceDto["deviceType"],
    serialNumber: string,
  ): Promise<Result<IotDeviceDto | null>> {
    return tryCatch(async () => {
      const storedSerial = sql`lower(regexp_replace(${iotDevices.serialNumber}, '[^A-Za-z0-9]', '', 'g'))`;
      const results = await this.database
        .select(deviceColumns)
        .from(iotDevices)
        .where(
          and(
            eq(iotDevices.deviceType, deviceType),
            inArray(storedSerial, serialSpellings(serialNumber, deviceType)),
            visibleDeviceCondition(this.database, userId),
          ),
        )
        .orderBy(
          desc(eq(iotDevices.serialNumber, serialNumber)),
          desc(eq(storedSerial, normalizedSerial(serialNumber))),
          asc(iotDevices.createdAt),
        )
        .limit(1);
      return results.length === 0 ? null : results[0];
    });
  }

  /**
   * The MultispeQs the caller can see whose registered address holds the four bytes a unit
   * reports over USB at one end, oldest first. Held through `multispeqAddressHolds`, so the rule
   * lives in one place. A retired device is out of service, so the unit someone just connected is
   * not it.
   */
  async findVisibleMultispeqsHoldingAddressPart(
    userId: string,
    addressPart: string,
  ): Promise<Result<IotDeviceDto[]>> {
    return tryCatch(async () => {
      const multispeqs = await this.database
        .select(deviceColumns)
        .from(iotDevices)
        .where(
          and(
            eq(iotDevices.deviceType, "multispeq"),
            ne(iotDevices.status, "retired"),
            visibleDeviceCondition(this.database, userId),
          ),
        )
        .orderBy(asc(iotDevices.createdAt));
      return multispeqs.filter((device) => multispeqAddressHolds(device.serialNumber, addressPart));
    });
  }

  /**
   * The family's devices the user can see under a serial its units cannot be held against, without
   * the retired ones.
   */
  async findVisibleUncomparableOfFamily(
    userId: string,
    deviceType: IotDeviceDto["deviceType"],
  ): Promise<Result<IotDeviceDto[]>> {
    return tryCatch(async () => {
      const family = await this.database
        .select(deviceColumns)
        .from(iotDevices)
        .where(
          and(
            eq(iotDevices.deviceType, deviceType),
            ne(iotDevices.status, "retired"),
            visibleDeviceCondition(this.database, userId),
          ),
        )
        .orderBy(asc(iotDevices.createdAt));
      return family.filter((device) => !isComparableSerial(device.serialNumber, deviceType));
    });
  }

  /**
   * The device that holds a serial in any family, or that is the same unit of the family asked
   * for, compared as the lookup compares. The row stored exactly as asked wins, then one in the
   * byte order asked, then the oldest.
   */
  async findHolderOfSerial(
    serialNumber: string,
    deviceType: IotDeviceDto["deviceType"],
  ): Promise<Result<IotDeviceDto | null>> {
    return tryCatch(async () => {
      const storedSerial = sql`lower(regexp_replace(${iotDevices.serialNumber}, '[^A-Za-z0-9]', '', 'g'))`;
      const isSameSerial = eq(storedSerial, normalizedSerial(serialNumber));
      const isSameUnit = and(
        eq(iotDevices.deviceType, deviceType),
        inArray(storedSerial, serialSpellings(serialNumber, deviceType)),
      );
      const results = await this.database
        .select(deviceColumns)
        .from(iotDevices)
        .where(or(isSameSerial, isSameUnit))
        .orderBy(
          desc(eq(iotDevices.serialNumber, serialNumber)),
          desc(isSameSerial),
          asc(iotDevices.createdAt),
        )
        .limit(1);
      return results.length === 0 ? null : results[0];
    });
  }

  /** The organization a registration lands in: the one asked for, else the creator's personal one. */
  async registrationOrganization(
    userId: string,
    targetOrganizationId: string | null | undefined,
  ): Promise<Result<string>> {
    return tryCatch(
      async () =>
        targetOrganizationId ?? (await ensurePersonalOrganization(this.database, { id: userId })),
    );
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

  async rename(deviceId: string, name: string): Promise<Result<IotDeviceDto | null>> {
    return tryCatch(async () => {
      const results = await this.database
        .update(iotDevices)
        .set({ name })
        .where(eq(iotDevices.id, deviceId))
        .returning(deviceColumns);
      return results.length === 0 ? null : results[0];
    });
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
  async delete(tx: DbOrTx, deviceId: string): Promise<IotDeviceDto[]> {
    await lockStaffedResource(tx, "device", deviceId, "update");

    await deleteResourceGrants(tx, "device", deviceId);

    return tx.delete(iotDevices).where(eq(iotDevices.id, deviceId)).returning(deviceColumns);
  }
}
