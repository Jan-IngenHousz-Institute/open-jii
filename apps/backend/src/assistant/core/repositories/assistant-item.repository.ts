import { Inject, Injectable } from "@nestjs/common";

import type { AssistantItemType } from "@repo/api/domains/assistant/assistant.schema";
import type { SharingResourceType } from "@repo/api/domains/sharing/sharing.schema";
import {
  and,
  assistantChanges,
  calibrationDefinitions,
  deviceGroups,
  eq,
  experimentDashboards,
  experimentJoinRequests,
  experiments,
  experimentVisualizations,
  flows,
  inArray,
  invitations,
  iotDevices,
  isNotPersonalOrgSql,
  macros,
  or,
  organizationJoinRequests,
  organizationMembers,
  organizations,
  profiles,
  protocolMacros,
  protocols,
  resourceGrants,
  sql,
  teams,
  workbooks,
  workbookVersions,
} from "@repo/database";
import type { DatabaseInstance, SQL, Transaction } from "@repo/database";

import { tryCatch } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import {
  getAnonymizedFirstName,
  getAnonymizedLastName,
} from "../../../common/utils/profile-anonymization";
import { accessibleResourceCondition } from "../../../common/utils/resource-access-scope";
import { roleTokenIncludes } from "../../../common/utils/role-tokens";
import type { ChangedItem } from "../change-rules";

const TABLES = {
  experiment: experiments,
  protocol: protocols,
  macro: macros,
  workbook: workbooks,
  calibration_definition: calibrationDefinitions,
  device_group: deviceGroups,
  device: iotDevices,
} as const satisfies Record<SharingResourceType, unknown>;
const TYPES = Object.keys(TABLES) as SharingResourceType[];

/** What is in an experiment and has a revision of its own. A flow has no name. */
const PARTS = {
  dashboard: { table: experimentDashboards, name: experimentDashboards.name },
  visualization: { table: experimentVisualizations, name: experimentVisualizations.name },
  flow: { table: flows, name: experiments.name },
} as const satisfies Record<Exclude<AssistantItemType, SharingResourceType>, unknown>;
export const PART_TYPES = Object.keys(PARTS) as (keyof typeof PARTS)[];

const REVISIONS = [
  ...TYPES.flatMap((type) => {
    const table = TABLES[type];
    return "revision" in table ? [{ type, table, from: sql`${table}`, owner: type }] : [];
  }),
  ...PART_TYPES.map((type) => {
    const { table } = PARTS[type];
    const from = sql`${table} JOIN ${experiments} ON ${experiments.id} = ${table.experimentId}`;
    return { type, table, from, owner: "experiment" as const };
  }),
];

/** Null for a type without a revision. */
export const editedTable = (itemType: string | null) =>
  REVISIONS.find(({ type }) => type === itemType)?.table ?? null;

/** Whether the platform shows the researcher this item. */
function isVisible(database: DatabaseInstance, type: SharingResourceType, userId: string) {
  const table = TABLES[type];
  return accessibleResourceCondition({
    ...{ database, resourceType: type, userId },
    resourceIdColumn: table.id,
    organizationIdColumn: table.organizationId,
    visibilityColumn: table.visibility,
  });
}

/**
 * The revision the item of a change has now. Null for an item without one, and for one that is gone
 * or that the researcher cannot see any more, so nothing tells them of later edits there.
 */
export const currentRevision = (database: DatabaseInstance, userId: string) =>
  sql<string | null>`CASE ${assistantChanges.itemType} ${sql.join(
    REVISIONS.map(
      ({ type, table, from, owner }) => sql`WHEN ${sql.raw(`'${type}'`)} THEN (
      SELECT ${table.revision}::text FROM ${from}
      WHERE ${table.id} = ${assistantChanges.itemId} AND ${isVisible(database, owner, userId)})`,
    ),
    sql` `,
  )} END`;

/** Who can see a new item of each type when nobody says. */
export const DEFAULT_VISIBILITY = Object.fromEntries(
  TYPES.map((type) => [type, TABLES[type].visibility.default]),
) as Record<SharingResourceType, "public" | "private">;

const personName = sql<string>`${getAnonymizedFirstName()} || ' ' || ${getAnonymizedLastName()}`;

/** What a change is about. */
export interface ItemTarget {
  /** What the researcher needs access to. */
  item: ChangedItem;
  /** What of it is changed, when that has a revision of its own. No id when there is only one. */
  part: { type: keyof typeof PARTS; id: string | null } | null;
}

export interface FoundItem {
  type: AssistantItemType;
  id: string;
  name: string;
  revision: string | null;
}

/** The links of one protocol or macro to several of the other kind. */
export interface ItemLinks {
  type: "protocol" | "macro";
  id: string;
  others: string[];
}

/** What a change needs to know about the items, people and groups it names. */
@Injectable()
export class AssistantItemRepository {
  constructor(@Inject("DATABASE") private readonly database: DatabaseInstance) {}

  /** Null when it is gone. Ask only for an item the researcher has access to. */
  find({ item, part }: ItemTarget): Promise<Result<FoundItem | null>> {
    return tryCatch(async () => {
      if (!part) {
        const table = TABLES[item.type];
        const rows = await this.database
          .select({
            ...{ id: table.id, name: nameOf(item.type) },
            revision: "revision" in table ? sql<string>`${table.revision}::text` : sql<null>`NULL`,
          })
          .from(table)
          .where(eq(table.id, item.id));
        return rows.length > 0 ? { ...rows[0], type: item.type } : null;
      }
      const { table, name } = PARTS[part.type];
      const rows = await this.database
        .select({ id: table.id, name, revision: table.revision })
        .from(table)
        .innerJoin(experiments, eq(experiments.id, table.experimentId))
        .where(
          and(
            eq(table.experimentId, item.id),
            part.id === null ? undefined : eq(table.id, part.id),
          ),
        );
      return rows.length > 0 ? { ...rows[0], type: part.type } : null;
    });
  }

  /** False for one the researcher cannot see, which its link must not tell apart. */
  isArchived(experimentId: string, userId: string): Promise<Result<boolean>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({ status: experiments.status })
        .from(experiments)
        .where(and(eq(experiments.id, experimentId), this.isVisible("experiment", userId)));
      return rows.at(0)?.status === "archived";
    });
  }

  /**
   * When a private experiment opens to everyone: the one that exists, or one made now without a
   * date. Null when the researcher cannot see it.
   */
  opensAt(experimentId: string | null, userId: string): Promise<Result<Date | null>> {
    return tryCatch(async () => {
      const { embargoUntil } = experiments;
      const rows = experimentId
        ? await this.database
            .select({ at: embargoUntil })
            .from(experiments)
            .where(and(eq(experiments.id, experimentId), this.isVisible("experiment", userId)))
        : await this.database
            .select({ at: sql<Date>`${embargoUntil.default}`.mapWith(embargoUntil) })
            .from(sql`(SELECT 1) AS one`);
      return rows.at(0)?.at ?? null;
    });
  }

  /**
   * What people call these ids. The model can put any id in a change, so each lookup finds only what
   * the platform shows the researcher somewhere.
   */
  namesOf(ids: string[], userId: string): Promise<Result<Record<string, string>>> {
    return tryCatch(async () => {
      if (ids.length === 0) return {};
      const found = await Promise.all([
        ...TYPES.map((type) => this.itemNames(type, ids, userId)),
        this.personNames(ids),
        this.organizationNames(ids, userId),
        this.teamNames(ids, userId),
        this.invitationNames(ids, userId),
        this.organizationRequestNames(ids, userId),
        this.experimentPartNames(ids, userId),
        this.workbookVersionNames(ids, userId),
      ]);
      return Object.fromEntries(found.flat().map(({ id, name }) => [id, name]));
    });
  }

  /** The people and groups behind these grants and requests, for whoever may share `item`. */
  sharingNamesOf(
    ids: string[],
    userId: string,
  ): Promise<Result<{ id: string; name: string; item: ChangedItem }[]>> {
    return tryCatch(async () => {
      if (ids.length === 0) return [];
      const [grants, requests] = await Promise.all([
        this.database
          .select({
            id: resourceGrants.id,
            name: sql<string>`coalesce(${personName}, ${organizations.name}, ${teams.name})`,
            item: { type: resourceGrants.resourceType, id: resourceGrants.resourceId },
          })
          .from(resourceGrants)
          .leftJoin(profiles, eq(profiles.userId, resourceGrants.granteeId))
          .leftJoin(organizations, eq(organizations.id, resourceGrants.granteeId))
          .leftJoin(teams, eq(teams.id, resourceGrants.granteeId))
          .where(inArray(resourceGrants.id, ids)),
        this.database
          .select({
            ...{ id: experimentJoinRequests.id, name: personName },
            experimentId: experimentJoinRequests.experimentId,
          })
          .from(experimentJoinRequests)
          .innerJoin(profiles, eq(profiles.userId, experimentJoinRequests.userId))
          .where(
            and(
              inArray(experimentJoinRequests.id, ids),
              // The platform lists only open requests, and answers a decision only to who made it.
              or(
                eq(experimentJoinRequests.status, "pending"),
                eq(experimentJoinRequests.decidedBy, userId),
              ),
            ),
          ),
      ]);
      return [
        ...grants,
        ...requests.map(({ id, name, experimentId }) => ({
          ...{ id, name },
          item: { type: "experiment" as const, id: experimentId },
        })),
      ];
    });
  }

  /** The others that are linked and since when, with whether that was between the two times. */
  linked(
    links: ItemLinks,
    during?: { from: Date; to: Date },
  ): Promise<Result<{ id: string; addedAt: string; isRecent: boolean }[]>> {
    return tryCatch(() =>
      this.database
        .select({
          id: links.type === "protocol" ? protocolMacros.macroId : protocolMacros.protocolId,
          addedAt: sql<string>`${protocolMacros.addedAt}::text`,
          isRecent: during ? sql<boolean>`${addedBetween(during)}` : sql<boolean>`false`,
        })
        .from(protocolMacros)
        .where(isLinkOf(links)),
    );
  }

  /** Removes the links if all that are there were added between the two times. */
  async unlink(
    tx: Transaction,
    links: ItemLinks,
    during: { from: Date; to: Date },
  ): Promise<boolean> {
    const rows = await tx
      .select({ isOurs: sql<boolean>`${addedBetween(during)}` })
      .from(protocolMacros)
      .where(isLinkOf(links))
      .for("update");
    if (rows.some(({ isOurs }) => !isOurs)) return false;
    // Somebody can have made one of them since the look.
    await tx.delete(protocolMacros).where(and(isLinkOf(links), addedBetween(during)));
    return true;
  }

  /** Links them as they were, so that an undo of the change that first did it still knows them. */
  async link(tx: Transaction, { type, id, others }: ItemLinks, addedAt: string): Promise<void> {
    const rows = others.map((other) => ({
      ...(type === "protocol"
        ? { protocolId: id, macroId: other }
        : { macroId: id, protocolId: other }),
      addedAt: sql`${addedAt}::timestamp`,
    }));
    await tx.insert(protocolMacros).values(rows).onConflictDoNothing();
  }

  private itemNames(type: SharingResourceType, ids: string[], userId: string) {
    const table = TABLES[type];
    return this.database
      .select({ id: table.id, name: nameOf(type) })
      .from(table)
      .where(and(inArray(table.id, ids), this.isVisible(type, userId)));
  }

  private isVisible(type: SharingResourceType, userId: string) {
    return isVisible(this.database, type, userId);
  }

  private personNames(ids: string[]) {
    return this.database
      .select({ id: profiles.userId, name: personName })
      .from(profiles)
      .where(inArray(profiles.userId, ids));
  }

  private isMember(userId: string, roles?: string[]) {
    return inArray(
      organizations.id,
      this.database
        .select({ id: organizationMembers.organizationId })
        .from(organizationMembers)
        .where(
          and(
            eq(organizationMembers.userId, userId),
            roles && roleTokenIncludes(organizationMembers.role, roles),
          ),
        ),
    );
  }

  private organizationNames(ids: string[], userId: string) {
    return this.database
      .select({ id: organizations.id, name: organizations.name })
      .from(organizations)
      .where(
        and(
          inArray(organizations.id, ids),
          or(
            this.isMember(userId),
            and(isNotPersonalOrgSql(), eq(organizations.visibility, "public")),
          ),
        ),
      );
  }

  private teamNames(ids: string[], userId: string) {
    return this.database
      .select({ id: teams.id, name: teams.name })
      .from(teams)
      .innerJoin(organizations, eq(organizations.id, teams.organizationId))
      .where(and(inArray(teams.id, ids), this.isMember(userId)));
  }

  /** The platform shows the address only to who sent the invitation. */
  private invitationNames(ids: string[], userId: string) {
    return this.database
      .select({
        id: invitations.id,
        name: sql<string>`coalesce(${invitations.invitedEmail}, ${invitations.email})`,
      })
      .from(invitations)
      .where(and(inArray(invitations.id, ids), eq(invitations.invitedBy, userId)));
  }

  private organizationRequestNames(ids: string[], userId: string) {
    return this.database
      .select({ id: organizationJoinRequests.id, name: personName })
      .from(organizationJoinRequests)
      .innerJoin(organizations, eq(organizations.id, organizationJoinRequests.organizationId))
      .innerJoin(profiles, eq(profiles.userId, organizationJoinRequests.userId))
      .where(
        and(inArray(organizationJoinRequests.id, ids), this.isMember(userId, ["owner", "admin"])),
      );
  }

  private async experimentPartNames(ids: string[], userId: string) {
    const parts = await Promise.all(
      Object.values(PARTS).map(({ table, name }) =>
        this.database
          .select({ id: table.id, name })
          .from(table)
          .innerJoin(experiments, eq(experiments.id, table.experimentId))
          .where(and(inArray(table.id, ids), this.isVisible("experiment", userId))),
      ),
    );
    return parts.flat();
  }

  private workbookVersionNames(ids: string[], userId: string) {
    return this.database
      .select({
        id: workbookVersions.id,
        name: sql<string>`${workbooks.name} || ' v' || ${workbookVersions.version}`,
      })
      .from(workbookVersions)
      .innerJoin(workbooks, eq(workbooks.id, workbookVersions.workbookId))
      .where(and(inArray(workbookVersions.id, ids), this.isVisible("workbook", userId)));
  }
}

const nameOf = (type: SharingResourceType) =>
  type === "device"
    ? sql<string>`coalesce(${iotDevices.name}, ${iotDevices.serialNumber})`
    : sql<string>`${TABLES[type].name}`;

function isLinkOf({ type, id, others }: ItemLinks): SQL | undefined {
  const [own, other] =
    type === "protocol"
      ? [protocolMacros.protocolId, protocolMacros.macroId]
      : [protocolMacros.macroId, protocolMacros.protocolId];
  return and(eq(own, id), inArray(other, others));
}

/** `added_at` holds UTC without saying so. */
const addedBetween = ({ from, to }: { from: Date; to: Date }) =>
  sql`${protocolMacros.addedAt} AT TIME ZONE 'UTC'
    BETWEEN ${from.toISOString()}::timestamptz AND ${to.toISOString()}::timestamptz`;
