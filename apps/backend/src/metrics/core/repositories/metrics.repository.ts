import { Inject, Injectable } from "@nestjs/common";

import type { ResourceKind } from "@repo/api/domains/metrics/metrics.schema";
import {
  and,
  count,
  countDistinct,
  eq,
  experiments,
  inArray,
  iotDevices,
  isNull,
  macros,
  ne,
  or,
  organizationMembers,
  organizations,
  protocols,
  resourceGrants,
  workbookVersions,
  workbooks,
} from "@repo/database";
import type { DatabaseInstance } from "@repo/database";

import { tryCatch } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import { accessibleResourceCondition } from "../../../common/utils/resource-access-scope";

const RESOURCE_TABLES = {
  experiment: experiments,
  protocol: protocols,
  macro: macros,
  workbook: workbooks,
};

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ExperimentOrganizationRow {
  experimentId: string;
  organizationId: string | null;
  /** The owning organization's ROR identifier, when it is linked. */
  rorId: string | null;
}

@Injectable()
export class MetricsRepository {
  constructor(
    @Inject("DATABASE")
    private readonly database: DatabaseInstance,
  ) {}

  /** Owning organization per experiment; feeds the institutions count and org scoping. */
  async getExperimentOrganizations(
    experimentIds: string[],
  ): Promise<Result<ExperimentOrganizationRow[]>> {
    return tryCatch(async () => {
      if (experimentIds.length === 0) {
        return [];
      }

      const rows = await this.database
        .select({
          experimentId: experiments.id,
          organizationId: experiments.organizationId,
          rorId: organizations.rorId,
        })
        .from(experiments)
        .leftJoin(organizations, eq(organizations.id, experiments.organizationId))
        .where(inArray(experiments.id, experimentIds));

      return rows;
    });
  }

  async getOrganizationExperimentIds(organizationId: string): Promise<Result<string[]>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({ id: experiments.id })
        .from(experiments)
        .where(eq(experiments.organizationId, organizationId));

      return rows.map((row) => row.id);
    });
  }

  /** Experiments the user created or holds a direct grant on; membership is
   * sole-sourced in resource_grants. The attribution set for "your
   * experiments", deliberately narrower than view access. */
  async getUserExperimentIds(userId: string): Promise<Result<string[]>> {
    return tryCatch(async () => {
      const [created, granted] = await Promise.all([
        this.database
          .select({ id: experiments.id })
          .from(experiments)
          .where(eq(experiments.createdBy, userId)),
        this.database
          .select({ id: resourceGrants.resourceId })
          .from(resourceGrants)
          .where(
            and(
              eq(resourceGrants.resourceType, "experiment"),
              eq(resourceGrants.granteeType, "user"),
              eq(resourceGrants.granteeId, userId),
            ),
          ),
      ]);

      return Array.from(new Set([...created, ...granted].map((row) => row.id)));
    });
  }

  /** Activity is only reported for these, so a caller cannot probe what they cannot see. */
  async getVisibleExperimentIds(userId: string): Promise<Result<string[]>> {
    return tryCatch(async () => {
      const accessScope = accessibleResourceCondition({
        database: this.database,
        resourceType: "experiment",
        resourceIdColumn: experiments.id,
        organizationIdColumn: experiments.organizationId,
        visibilityColumn: experiments.visibility,
        userId,
      });

      const rows = await this.database
        .select({ id: experiments.id })
        .from(experiments)
        // The list page hides archived experiments by default, so a header
        // counting them would not describe the rows underneath.
        .where(and(accessScope, ne(experiments.status, "archived")));
      return rows.map((row) => row.id);
    });
  }

  async getVisibleProtocolIds(userId: string): Promise<Result<string[]>> {
    return this.visibleIds(userId, "protocol", protocols);
  }

  async getVisibleMacroIds(userId: string): Promise<Result<string[]>> {
    return this.visibleIds(userId, "macro", macros);
  }

  async getVisibleWorkbookIds(userId: string): Promise<Result<string[]>> {
    return this.visibleIds(userId, "workbook", workbooks);
  }

  /** Resolve the warehouse's version ids across the whole workbook kind. */
  async getWorkbookVersionMapForVersions(
    versionIds: string[],
  ): Promise<Result<Map<string, string>>> {
    return tryCatch(async () => {
      const versions = new Map<string, string>();
      const validVersionIds = versionIds.filter((id) => UUID_PATTERN.test(id));
      for (let index = 0; index < validVersionIds.length; index += 10_000) {
        const rows = await this.database
          .select({ versionId: workbookVersions.id, workbookId: workbookVersions.workbookId })
          .from(workbookVersions)
          .where(inArray(workbookVersions.id, validVersionIds.slice(index, index + 10_000)));

        for (const row of rows) {
          versions.set(row.versionId, row.workbookId);
        }
      }

      return versions;
    });
  }

  /** Each registered device's family by its thing name, the client id it publishes under. */
  async getDeviceTypeMapForThingNames(thingNames: string[]): Promise<Result<Map<string, string>>> {
    return tryCatch(async () => {
      const deviceTypes = new Map<string, string>();
      for (let index = 0; index < thingNames.length; index += 10_000) {
        const rows = await this.database
          .select({ thingName: iotDevices.thingName, deviceType: iotDevices.deviceType })
          .from(iotDevices)
          .where(inArray(iotDevices.thingName, thingNames.slice(index, index + 10_000)));

        for (const row of rows) {
          deviceTypes.set(row.thingName, row.deviceType);
        }
      }

      return deviceTypes;
    });
  }

  /**
   * The warehouse knows the busiest resource by id only. Scoped to what the
   * caller may read: callers pass ids that already cleared the check, and this
   * keeps that true of any later one.
   */
  async getResourceName(
    kind: ResourceKind,
    id: string,
    userId: string,
  ): Promise<Result<string | null>> {
    return tryCatch(async () => {
      const table = RESOURCE_TABLES[kind];
      const accessScope = accessibleResourceCondition({
        database: this.database,
        resourceType: kind,
        resourceIdColumn: table.id,
        organizationIdColumn: table.organizationId,
        visibilityColumn: table.visibility,
        userId,
      });

      const rows = await this.database
        .select({ name: table.name })
        .from(table)
        .where(and(eq(table.id, id), accessScope));

      return rows[0]?.name ?? null;
    });
  }

  private async visibleIds(
    userId: string,
    resourceType: "protocol" | "macro" | "workbook",
    table: typeof protocols | typeof macros | typeof workbooks,
  ): Promise<Result<string[]>> {
    return tryCatch(async () => {
      const accessScope = accessibleResourceCondition({
        database: this.database,
        resourceType,
        resourceIdColumn: table.id,
        organizationIdColumn: table.organizationId,
        visibilityColumn: table.visibility,
        userId,
      });

      const rows = await this.database.select({ id: table.id }).from(table).where(accessScope);
      return rows.map((row) => row.id);
    });
  }

  async isOrganizationMember(userId: string, organizationId: string): Promise<Result<boolean>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({ value: count() })
        .from(organizationMembers)
        .where(
          and(
            eq(organizationMembers.userId, userId),
            eq(organizationMembers.organizationId, organizationId),
          ),
        );

      return (rows[0]?.value ?? 0) > 0;
    });
  }

  async countPublicExperiments(): Promise<Result<number>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({ value: count() })
        .from(experiments)
        .where(eq(experiments.visibility, "public"));

      return rows[0]?.value ?? 0;
    });
  }

  /** Experiments granted beyond creator and owning org. Seeded creator-control
   * grants (create-into-org and the org-backfill migration) and grants to the
   * experiment's own organization are internal staffing, not sharing. */
  async countSharedExperiments(): Promise<Result<number>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({ value: countDistinct(resourceGrants.resourceId) })
        .from(resourceGrants)
        .innerJoin(experiments, eq(resourceGrants.resourceId, experiments.id))
        .where(
          and(
            eq(resourceGrants.resourceType, "experiment"),
            or(
              ne(resourceGrants.granteeType, "user"),
              ne(resourceGrants.granteeId, experiments.createdBy),
            ),
            or(
              ne(resourceGrants.granteeType, "organization"),
              isNull(experiments.organizationId),
              ne(resourceGrants.granteeId, experiments.organizationId),
            ),
          ),
        );

      return rows[0]?.value ?? 0;
    });
  }
}
