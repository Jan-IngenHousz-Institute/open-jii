import { Injectable, Inject } from "@nestjs/common";
import { z } from "zod";

import type { SharingResourceType } from "@repo/api/domains/sharing/sharing.schema";
import { removeAuthorizationCodes } from "@repo/auth/oauth-consent-storage";
import {
  alias,
  eq,
  asc,
  ne,
  or,
  and,
  calibrationDefinitions,
  ilike,
  inArray,
  deviceGroups,
  gt,
  iotDevices,
  macros,
  profiles,
  protocols,
  users,
  accounts,
  apiKeys,
  passkeys,
  sessions,
  oauthConsents,
  // authenticators table removed - Better Auth uses accounts table
  experiments,
  experimentMembers,
  exists,
  invitations,
  notExists,
  notifications,
  organizationInvitations,
  organizationJoinRequests,
  organizationMembers,
  organizations,
  resourceVisits,
  sql,
  teamMembers,
  isNull,
  syncPersonalOrganizationName,
  personalOrgSlug,
  personalOrgName,
  deleteGranteeGrants,
  resourceGrants,
  isLivingUser,
  lockUserAccount,
  workbooks,
} from "@repo/database";
import type { AnyColumn, DatabaseInstance, DbOrTx, Transaction } from "@repo/database";

import { ErrorCodes } from "../../../common/utils/error-codes";
import { AppError, Result, tryCatch } from "../../../common/utils/fp-utils";
import { escapeLike, trigramMatch } from "../../../common/utils/fts";
import {
  getAnonymizedFirstName,
  getAnonymizedLastName,
  getAnonymizedBio,
  getAnonymizedAvatarUrl,
  getAnonymizedEmail,
  getAnonymizedPosition,
  getAnonymizedAffiliation,
  getAnonymizedAffiliationRor,
  getAnonymizedCountry,
  getAnonymizedLinks,
  getAnonymizedResearchInterests,
  getAnonymizedOrcidImportedAt,
} from "../../../common/utils/profile-anonymization";
import {
  findBlockingOrganizations,
  findBlockingResources,
  lockAndFindBlockingOrganizations,
  lockAndFindBlockingResources,
} from "../../../sharing/core/resource-staffing";
import type { BlockingResourceKey } from "../../../sharing/core/resource-staffing";
import {
  ApiKeyState,
  CreateUserDto,
  EMPTY_PROFILE_FIELDS,
  UpdateUserDto,
  UserDto,
  SearchUsersParams,
  UserProfileWithFieldsDto,
  UserSearchResultDto,
  CreateUserProfileDto,
  TrustedProfileWrite,
  UserProfileMetadata,
  SoleAdminResource,
  SoleOwnedOrganization,
  PendingOrganizationInvitation,
  UserSignInMethods,
} from "../models/user.model";

/**
 * The two refusals account deletion can produce. Shared with the use case's pre-flight
 * check, so the user sees the same wording whichever of the two fires.
 */
export const SOLE_RESOURCE_ADMIN_MESSAGE =
  "Cannot delete account - you are the only admin of one or more experiments, macros, protocols, workbooks or devices. Please assign other admins before deleting.";

export const SOLE_ORGANIZATION_OWNER_MESSAGE =
  "Cannot delete account - you are the only owner of one or more organizations. Please make someone else an owner, or delete those organizations, before deleting your account.";

/** Drizzle has no array aggregate; an empty set aggregates to null, hence the fallback. */
function idList(column: AnyColumn) {
  return sql<string[]>`coalesce(array_agg(${column}::text), '{}')`;
}

/**
 * The stored ROR identifier describes the affiliation text, so different text clears it and
 * the same text keeps it.
 */
function rorKeptWhileAffiliationUnchanged(newAffiliation: string | null) {
  return sql<
    string | null
  >`CASE WHEN ${profiles.affiliation} IS NOT DISTINCT FROM ${newAffiliation}::varchar THEN ${profiles.affiliationRor} ELSE NULL END`;
}

/** Whether a column still holds the value an edit started from, null matching null. */
function stillHolds(column: AnyColumn, startedFrom: string | null) {
  return startedFrom === null ? isNull(column) : eq(column, startedFrom);
}

@Injectable()
export class UserRepository {
  constructor(
    @Inject("DATABASE")
    private readonly database: DatabaseInstance,
  ) {}

  /** Runs `work` as one transaction, so a write and the copy it owes land together or not at all. */
  async transaction<T>(work: (tx: Transaction) => Promise<T>): Promise<Result<T>> {
    return tryCatch(() => this.database.transaction(work));
  }

  async create(createUserDto: CreateUserDto): Promise<Result<UserDto[]>> {
    return tryCatch(() => this.database.insert(users).values(createUserDto).returning());
  }

  async findOne(id: string): Promise<Result<UserDto | null>> {
    return tryCatch(async () => {
      const result = await this.database.select().from(users).where(eq(users.id, id)).limit(1);

      return result.length > 0 ? result[0] : null;
    });
  }

  async findOpenAccount(
    id: string,
  ): Promise<Result<Pick<UserDto, "id" | "name" | "email"> | null>> {
    return tryCatch(async () => {
      const accounts = await this.database
        .select({ id: users.id, name: users.name, email: users.email })
        .from(users)
        .leftJoin(profiles, eq(profiles.userId, users.id))
        .where(and(eq(users.id, id), isNull(profiles.deletedAt)))
        .limit(1);
      return accounts.length > 0 ? accounts[0] : null;
    });
  }

  async findByEmail(email: string): Promise<Result<UserDto | null>> {
    return tryCatch(async () => {
      const result = await this.database
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      return result.length > 0 ? result[0] : null;
    });
  }

  /**
   * The user id behind an address, compared lowercased (OAuth accounts may carry mixed
   * case). Must agree with `hasAccountForEmail` in `packages/auth`: together they decide
   * who sends the organization invitation email.
   */
  async findIdByEmail(email: string): Promise<Result<string | null>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({ id: users.id })
        .from(users)
        .where(sql`lower(${users.email}) = lower(${email})`)
        .limit(1);

      return rows[0]?.id ?? null;
    });
  }

  /** An API key's state, read from its row, which counts no request against the key's quota. */
  async findApiKeyState(id: string): Promise<Result<ApiKeyState | null>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({
          referenceId: apiKeys.referenceId,
          enabled: apiKeys.enabled,
          expiresAt: apiKeys.expiresAt,
        })
        .from(apiKeys)
        .where(eq(apiKeys.id, id))
        .limit(1);

      return rows[0] ?? null;
    });
  }

  /**
   * The person's ways to sign in, as `canRemoveSignInMethod` reads them, with the passkey
   * ids alongside so a caller can tell whether a passkey is theirs. Read from the
   * database rather than the session, whose cached copy of the user can be a day old.
   */
  async findSignInMethods(userId: string): Promise<Result<UserSignInMethods | null>> {
    return tryCatch(async () => {
      // An aggregate without GROUP BY always answers one row, so a person with no passkeys
      // or no connections still gets one, with an empty list. Drizzle selects a CTE's
      // fields by their bare alias, so the two aliases must differ.
      const userPasskeys = this.database.$with("user_passkeys").as(
        this.database
          .select({ ids: idList(passkeys.id).as("passkey_ids") })
          .from(passkeys)
          .where(eq(passkeys.userId, userId)),
      );
      const userAccounts = this.database.$with("user_accounts").as(
        this.database
          .select({ ids: idList(accounts.id).as("account_ids") })
          .from(accounts)
          .where(eq(accounts.userId, userId)),
      );

      const rows = await this.database
        .with(userPasskeys, userAccounts)
        .select({
          email: users.email,
          emailVerified: users.emailVerified,
          passkeyIds: userPasskeys.ids,
          accountIds: userAccounts.ids,
        })
        .from(users)
        .crossJoin(userPasskeys)
        .crossJoin(userAccounts)
        .where(eq(users.id, userId))
        .limit(1);

      const row = rows.at(0);
      if (!row) return null;

      return { ...row, passkeyCount: row.passkeyIds.length };
    });
  }

  /**
   * The iD of the person's connected ORCID account, or null. Nothing stops a second ORCID
   * account through a hand-made link request, so the oldest one answers.
   */
  async findOrcidId(userId: string): Promise<Result<string | null>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({ accountId: accounts.accountId })
        .from(accounts)
        .where(and(eq(accounts.userId, userId), eq(accounts.providerId, "orcid")))
        .orderBy(asc(accounts.createdAt), asc(accounts.id))
        .limit(1);

      return rows[0]?.accountId ?? null;
    });
  }

  /**
   * Pending, unexpired organization invitations for an address, compared lowercased, that
   * the user has no notification row for yet. Runs on every sign-in, so already-notified
   * invitations are filtered here rather than by a no-op insert each. Lives here rather
   * than in `OrganizationRepository` because `UserModule` cannot import organizations.
   */
  async findPendingOrganizationInvitationsToNotify(
    userId: string,
    email: string,
  ): Promise<Result<PendingOrganizationInvitation[]>> {
    return tryCatch(() =>
      this.database
        .select({
          id: organizationInvitations.id,
          organizationId: organizationInvitations.organizationId,
          inviterId: organizationInvitations.inviterId,
          role: organizationInvitations.role,
          organizationName: organizations.name,
        })
        .from(organizationInvitations)
        .innerJoin(organizations, eq(organizations.id, organizationInvitations.organizationId))
        .where(
          and(
            sql`lower(${organizationInvitations.email}) = lower(${email})`,
            eq(organizationInvitations.status, "pending"),
            gt(organizationInvitations.expiresAt, new Date()),
            notExists(
              this.database
                .select({ one: sql`1` })
                .from(notifications)
                .where(
                  and(
                    eq(notifications.recipientId, userId),
                    eq(
                      notifications.dedupeKey,
                      sql`'organization_invitation_received:' || ${organizationInvitations.id}`,
                    ),
                  ),
                ),
            ),
          ),
        ),
    );
  }

  /**
   * Gives the pending invitations for an address, organization and experiment alike, to
   * another address, compared lowercased. Where the same organization or resource already
   * has one pending for the new address, the old one is retired instead, so nothing stays
   * pending for an address the account has let go.
   *
   * Only while the account, still open, holds the new address: two changes confirmed together
   * each carry, and the one whose address lost must move nothing. The account's row is locked
   * for the read and the move, so its address cannot change in between. `held` says which.
   */
  async moveInvitations(
    userId: string,
    fromEmail: string,
    toEmail: string,
  ): Promise<Result<{ held: boolean; moved: number; retired: number }>> {
    const now = new Date();
    const from = fromEmail.toLowerCase();
    const to = toEmail.toLowerCase();

    return tryCatch(() =>
      this.database.transaction(async (tx) => {
        const account = await tx
          .select({ email: users.email })
          .from(users)
          .where(eq(users.id, userId))
          .for("share");
        const held =
          account.length > 0 &&
          account[0].email.toLowerCase() === to &&
          (await isLivingUser(tx, userId));
        if (!held) {
          return { held: false, moved: 0, retired: 0 };
        }

        const heldInvitation = alias(organizationInvitations, "held");
        const pendingInvitation = and(
          sql`lower(${organizationInvitations.email}) = ${from}`,
          eq(organizationInvitations.status, "pending"),
          gt(organizationInvitations.expiresAt, now),
        );
        const canceled = await tx
          .update(organizationInvitations)
          .set({ status: "canceled" })
          .where(
            and(
              pendingInvitation,
              exists(
                tx
                  .select({ one: sql`1` })
                  .from(heldInvitation)
                  .where(
                    and(
                      sql`${heldInvitation.organizationId} = ${sql.identifier("organization_invitations")}.${sql.identifier("organization_id")}`,
                      sql`lower(${heldInvitation.email}) = ${to}`,
                      eq(heldInvitation.status, "pending"),
                      gt(heldInvitation.expiresAt, now),
                    ),
                  ),
              ),
            ),
          )
          .returning({ id: organizationInvitations.id });
        const movedToOrganizations = await tx
          .update(organizationInvitations)
          .set({
            email: to,
            invitedEmail: sql`coalesce(${organizationInvitations.invitedEmail}, ${organizationInvitations.email})`,
          })
          .where(pendingInvitation)
          .returning({ id: organizationInvitations.id });

        const heldResourceInvitation = alias(invitations, "held");
        const pendingResourceInvitation = and(
          eq(invitations.email, from),
          eq(invitations.status, "pending"),
        );
        const revoked = await tx
          .update(invitations)
          .set({ status: "revoked" })
          .where(
            and(
              pendingResourceInvitation,
              exists(
                tx
                  .select({ one: sql`1` })
                  .from(heldResourceInvitation)
                  .where(
                    and(
                      sql`${heldResourceInvitation.resourceType} = ${sql.identifier("invitations")}.${sql.identifier("resource_type")}`,
                      sql`${heldResourceInvitation.resourceId} is not distinct from ${sql.identifier("invitations")}.${sql.identifier("resource_id")}`,
                      eq(heldResourceInvitation.email, to),
                      eq(heldResourceInvitation.status, "pending"),
                    ),
                  ),
              ),
            ),
          )
          .returning({ id: invitations.id });
        const movedToResources = await tx
          .update(invitations)
          .set({
            email: to,
            invitedEmail: sql`coalesce(${invitations.invitedEmail}, ${invitations.email})`,
          })
          .where(pendingResourceInvitation)
          .returning({ id: invitations.id });

        return {
          held: true,
          moved: movedToOrganizations.length + movedToResources.length,
          retired: canceled.length + revoked.length,
        };
      }),
    );
  }

  async findUsersByIds(userIds: string[]): Promise<Result<UserProfileMetadata[]>> {
    return tryCatch(async () => {
      // users.id is a uuid column; a non-uuid id would raise a Postgres cast
      // error and fail the whole batch, so drop malformed ids here.
      const validIds = userIds.filter((id) => z.string().guid().safeParse(id).success);
      if (validIds.length === 0) {
        return [];
      }

      const result = await this.database
        .select({
          userId: users.id,
          firstName: getAnonymizedFirstName(),
          lastName: getAnonymizedLastName(),
          avatarUrl: getAnonymizedAvatarUrl(),
        })
        .from(users)
        .innerJoin(profiles, eq(users.id, profiles.userId))
        .where(inArray(users.id, validIds));

      return result;
    });
  }

  async search(params: SearchUsersParams): Promise<Result<UserSearchResultDto[]>> {
    return tryCatch(() => {
      const fullName = sql<string>`(${profiles.firstName} || ' ' || ${profiles.lastName})`;
      const isExactEmail = sql<boolean>`lower(${users.email}) = lower(${params.query})`;

      // Names match loosely: substring (ILIKE) handles prefixes, trigram (%) adds typo
      // tolerance. An address matches only in full, so search cannot enumerate them.
      return this.database
        .select({
          userId: profiles.userId,
          firstName: getAnonymizedFirstName(),
          lastName: getAnonymizedLastName(),
          email: getAnonymizedEmail(),
          matchedEmail: isExactEmail,
          createdAt: profiles.createdAt,
          bio: getAnonymizedBio(),
          avatarUrl: getAnonymizedAvatarUrl(),
          activated: profiles.activated,
          deletedAt: profiles.deletedAt,
          updatedAt: profiles.updatedAt,
        })
        .from(profiles)
        .innerJoin(users, eq(profiles.userId, users.id))
        .where(
          and(
            eq(profiles.activated, true),
            isNull(profiles.deletedAt),
            or(
              trigramMatch(profiles.firstName, params.query),
              trigramMatch(profiles.lastName, params.query),
              ilike(fullName, `%${escapeLike(params.query)}%`),
              isExactEmail,
            ),
          ),
        )
        .orderBy(
          sql`CASE WHEN ${isExactEmail} THEN 0 ELSE 1 END`,
          sql`similarity(${fullName}, ${params.query}) DESC`,
          asc(profiles.firstName),
          // Names tie constantly, and without a unique tiebreaker paging drops rows.
          asc(profiles.userId),
        )
        .limit(params.limit)
        .offset(params.offset);
    });
  }

  /** A user other people may look up: one with a live, activated profile. */
  async findDiscoverable(id: string): Promise<Result<UserDto | null>> {
    return tryCatch(async () => {
      const result = await this.database
        .select({ user: users })
        .from(users)
        .innerJoin(profiles, eq(profiles.userId, users.id))
        .where(and(eq(users.id, id), eq(profiles.activated, true), isNull(profiles.deletedAt)))
        .limit(1);

      return result.length > 0 ? result[0].user : null;
    });
  }

  /** A concurrent retry must preserve the first acceptance time and publication together. */
  async register(tx: Transaction, id: string, termsVersion: string): Promise<void> {
    const updated = await tx
      .update(users)
      .set({
        termsAcceptedAt: sql`coalesce(${users.termsAcceptedAt}, now())`,
        termsVersion: sql`case when ${users.termsAcceptedAt} is null then ${termsVersion} else ${users.termsVersion} end`,
        registered: true,
      })
      .where(eq(users.id, id))
      .returning({ id: users.id });
    if (updated.length === 0) throw AppError.notFound("User not found");
  }

  async update(id: string, updateUserDto: UpdateUserDto): Promise<Result<UserDto[]>> {
    return tryCatch(() =>
      this.database.update(users).set(updateUserDto).where(eq(users.id, id)).returning(),
    );
  }

  /**
   * Returns the resources this user is the last answerable person for, across every
   * shareable type. These block account deletion.
   *
   * See {@link findBlockingResources} for the two prongs. This is the pre-flight
   * check that drives the delete dialog's blocker list and hand-off flow; the
   * authoritative re-check runs inside the deletion transaction.
   */
  async findSoleAdminResources(userId: string): Promise<Result<SoleAdminResource[]>> {
    return tryCatch(async () => {
      const keys = await findBlockingResources(this.database, userId);
      return this.hydrateResources(keys);
    });
  }

  /**
   * Put names (and, for experiments, the lifecycle status) on the polymorphic
   * `{type, id}` keys the blocking query returns — that is what the delete dialog
   * lists. One query per type present, rather than per resource.
   */
  private async hydrateResources(keys: BlockingResourceKey[]): Promise<SoleAdminResource[]> {
    if (keys.length === 0) {
      return [];
    }

    const idsByType = new Map<SharingResourceType, string[]>();
    for (const key of keys) {
      idsByType.set(key.resource_type, [...(idsByType.get(key.resource_type) ?? []), key.id]);
    }

    const tables = {
      macro: macros,
      protocol: protocols,
      workbook: workbooks,
      device_group: deviceGroups,
      calibration_definition: calibrationDefinitions,
    } as const;
    const hydrated = await Promise.all(
      [...idsByType].map(async ([resourceType, ids]): Promise<SoleAdminResource[]> => {
        if (resourceType === "experiment") {
          const rows = await this.database
            .select({ id: experiments.id, name: experiments.name, status: experiments.status })
            .from(experiments)
            .where(inArray(experiments.id, ids));
          return rows.map((row) => ({ resourceType, ...row }));
        }
        if (resourceType === "device") {
          // A device's `name` is an optional label, so it falls back to the serial
          // number — same order the detail page's title uses, minus its third
          // fallback, which is a localized string and has no place in a repository.
          const rows = await this.database
            .select({
              id: iotDevices.id,
              name: sql<string>`coalesce(${iotDevices.name}, ${iotDevices.serialNumber})`,
            })
            .from(iotDevices)
            .where(inArray(iotDevices.id, ids));
          return rows.map((row) => ({ resourceType, id: row.id, name: row.name, status: null }));
        }
        const table = tables[resourceType];
        const rows = await this.database
          .select({ id: table.id, name: table.name })
          .from(table)
          .where(inArray(table.id, ids));
        return rows.map((row) => ({ resourceType, id: row.id, name: row.name, status: null }));
      }),
    );

    return hydrated.flat();
  }

  /**
   * Shared organizations whose only living owner is this user — see
   * {@link findBlockingOrganizations}. Pre-flight only; the authoritative re-check runs
   * inside the deletion transaction.
   */
  async findSoleOwnedOrganizations(userId: string): Promise<Result<SoleOwnedOrganization[]>> {
    return tryCatch(async () => {
      const rows = await findBlockingOrganizations(this.database, userId);
      return rows.map(({ id, name, slug }) => ({ id, name, slug }));
    });
  }

  async isOnlyAdminOfAnyResources(userId: string): Promise<Result<boolean>> {
    const result = await this.findSoleAdminResources(userId);
    return result.map((soleAdminResources: SoleAdminResource[]) => soleAdminResources.length > 0);
  }

  /**
   * The deletion guard: refuses when the user is the last person answerable for a
   * resource or a shared organization. Organizations first, so owner rows are claimed
   * before any grant row — the lock order every other path uses.
   *
   * @throws AppError (403) when the user is the last answerable person for either
   */
  private async assertDeletionUnblocked(tx: Transaction, userId: string): Promise<void> {
    const blockingOrganizations = await lockAndFindBlockingOrganizations(tx, userId);

    if (blockingOrganizations.length > 0) {
      throw AppError.forbidden(SOLE_ORGANIZATION_OWNER_MESSAGE);
    }

    const blocking = await lockAndFindBlockingResources(tx, userId);

    if (blocking.length > 0) {
      throw AppError.forbidden(SOLE_RESOURCE_ADMIN_MESSAGE);
    }
  }

  /**
   * The activated people who hold a direct grant on a resource, minus one user —
   * the transfer candidates the delete dialog offers for a blocking resource.
   * Deactivated and soft-deleted accounts are excluded: handing admin to one would
   * re-orphan the resource, and the transfer use case rejects them anyway.
   */
  async findGranteeProfiles(
    resourceType: SharingResourceType,
    resourceId: string,
    excludeUserId: string,
  ): Promise<Result<UserProfileMetadata[]>> {
    return tryCatch(() =>
      this.database
        .select({
          userId: profiles.userId,
          firstName: profiles.firstName,
          lastName: profiles.lastName,
          avatarUrl: profiles.avatarUrl,
        })
        .from(resourceGrants)
        .innerJoin(profiles, eq(profiles.userId, resourceGrants.granteeId))
        .where(
          and(
            eq(resourceGrants.resourceType, resourceType),
            eq(resourceGrants.resourceId, resourceId),
            eq(resourceGrants.granteeType, "user"),
            ne(resourceGrants.granteeId, excludeUserId),
            eq(profiles.activated, true),
            isNull(profiles.deletedAt),
          ),
        ),
    );
  }

  /** Closes the account. Run it inside `transaction`, which its locks and re-checks rely on. */
  async delete(tx: Transaction, id: string): Promise<void> {
    // 0. Claim the account exclusively first. Creation takes the same row
    //    (shared), so either a create commits first and its grant is swept up
    //    below, or it queues behind this and refuses. Without the lock a create
    //    could land a grant *after* the teardown, and nothing revisits those.
    await lockUserAccount(tx, id, "update");

    // 1. Revoke every credential, browser session and app approval. The user row
    //    is kept for referential integrity, so its credential FKs never cascade;
    //    an approval takes its app's stored tokens with it.
    await tx.delete(apiKeys).where(eq(apiKeys.referenceId, id));
    await tx.delete(passkeys).where(eq(passkeys.userId, id));
    await tx.delete(accounts).where(eq(accounts.userId, id));
    await tx.delete(sessions).where(eq(sessions.userId, id));
    await tx.delete(oauthConsents).where(eq(oauthConsents.userId, id));
    await removeAuthorizationCodes(tx, id);

    // 2. Re-check the deletion blockers inside the transaction. The pre-flight
    //    checks in DeleteUserUseCase drive the hand-off UX but are raceable on
    //    their own: two last admins (or two co-owners of one organization)
    //    deleting at once would both see the other and both commit.
    await this.assertDeletionUnblocked(tx, id);

    // Clear the dormant roster rows and every grant. `can()` reads
    // resource_grants, so leaving grants behind keeps a deleted account's access
    // alive, and nothing cascades on the grantee side.

    await tx.delete(experimentMembers).where(eq(experimentMembers.userId, id));
    await deleteGranteeGrants(tx, id, "user");
    // The user row survives the soft-delete, so its visits do not cascade away.
    await tx.delete(resourceVisits).where(eq(resourceVisits.userId, id));
    // Their params can name the account's addresses; the deliveries cascade with them.
    await tx.delete(notifications).where(eq(notifications.recipientId, id));

    await this.sweepOrganizationAssociations(tx, id);

    // 3. Scrub PII and mark deleted. An upsert, not an update: `deleted_at` is
    //    the only closed-account marker, and an UPDATE does nothing for someone
    //    who never onboarded, leaving them a living owner forever.
    const scrubbed = {
      firstName: "Deleted",
      lastName: "User",
      bio: null,
      avatarUrl: null,
      ...EMPTY_PROFILE_FIELDS,
      orcidImportedAt: null,
      deletedAt: sql`now() AT TIME ZONE 'UTC'`,
    };
    await tx
      .insert(profiles)
      .values({ userId: id, ...scrubbed })
      .onConflictDoUpdate({ target: profiles.userId, set: scrubbed });

    // 4. Soft-delete user: scrub PII
    await tx
      .update(users)
      .set({
        name: `Deleted User`,
        email: sql`'deleted-' || ${users.id} || '@example.com'`,
        image: null,
        emailVerified: false,
        termsAcceptedAt: null,
        termsVersion: null,
      })
      .where(eq(users.id, id));

    // 5. Scrub the personal org name (embeds the real name as
    //    "<First Last>'s workspace"). The personal org and its membership are the
    //    two the sweep above keeps: soft-delete keeps the user row, and the org
    //    retains ownership of what it owns, which needs an owner to stay reachable.
    await tx
      .update(organizations)
      .set({ name: personalOrgName("Deleted User") })
      .where(eq(organizations.slug, personalOrgSlug(id)));
  }

  /**
   * Drop every organization association except the personal workspace's, which survives
   * the soft-delete and must keep its owner. A membership left standing is not dormant:
   * Better Auth counts owner rows straight out of the table and never reads
   * `profiles.deleted_at`. Safe because {@link assertDeletionUnblocked} has established
   * that every other organization this user owns keeps a living owner.
   */
  private async sweepOrganizationAssociations(tx: Transaction, id: string): Promise<void> {
    await tx.delete(organizationMembers).where(
      and(
        eq(organizationMembers.userId, id),
        notExists(
          tx
            .select({ ownIt: sql`1` })
            .from(organizations)
            .where(
              and(
                eq(organizations.id, organizationMembers.organizationId),
                eq(organizations.slug, personalOrgSlug(id)),
              ),
            ),
        ),
      ),
    );

    // No carve-out for the personal workspace: team creation is refused there, so it
    // has none — asserted in the deletion spec rather than assumed here.
    await tx.delete(teamMembers).where(eq(teamMembers.userId, id));

    // Pending only, on both. A decided request or invitation is history and reads
    // correctly against a closed account; a pending one is a claim on a mailbox that
    // no longer exists, since step 4 below rewrites the address to
    // `deleted-<id>@example.com`. Left alone it would sit in the inviter's Invited
    // list forever and hold a slot against `invitationLimit`.
    await tx
      .delete(organizationJoinRequests)
      .where(
        and(
          eq(organizationJoinRequests.userId, id),
          eq(organizationJoinRequests.status, "pending"),
        ),
      );

    await tx.delete(organizationInvitations).where(
      and(
        eq(organizationInvitations.status, "pending"),
        // Compared case-insensitively: Better Auth stores an invitation's address as
        // the inviter typed it, and the auto-accept lookup lower-cases to match.
        sql`lower(${organizationInvitations.email}) = (
          SELECT lower(${users.email}) FROM ${users} WHERE ${users.id} = ${id}
        )`,
      ),
    );
  }

  /**
   * Run it inside `transaction`: a first profile also names the personal org after it, and a
   * failed rename must roll the profile back. `trusted` is an ORCID import or a ROR pick; either
   * writes only to an existing, active profile, and an import only while the ORCID connection it
   * read through is still there.
   */
  async createOrUpdateUserProfile(
    tx: DbOrTx,
    userId: string,
    createUserProfileDto: CreateUserProfileDto,
    trusted?: TrustedProfileWrite,
  ): Promise<Pick<CreateUserProfileDto, "firstName" | "lastName" | "bio" | "activated">> {
    const { expectedResearchInterests, expectedLinks, ...fields } = createUserProfileDto;
    const imported = trusted && "orcidId" in trusted ? trusted : undefined;
    const picked = trusted && "rorId" in trusted ? trusted : undefined;
    const trustedRor = imported ? imported.affiliationRor : picked?.rorId;
    const trustedColumns = {
      ...(imported ? { orcidImportedAt: imported.orcidImportedAt } : {}),
      ...(trustedRor !== undefined ? { affiliationRor: trustedRor } : {}),
    };
    if (imported) {
      // Held until the import commits, so a disconnect cannot land between this check and it.
      const connection = await tx
        .select({ id: accounts.id })
        .from(accounts)
        .where(
          and(
            eq(accounts.userId, userId),
            eq(accounts.providerId, "orcid"),
            eq(accounts.accountId, imported.orcidId),
          ),
        )
        .limit(1)
        .for("share");
      if (connection.length === 0) {
        throw AppError.notFound("No ORCID account is connected", ErrorCodes.ORCID_NOT_CONNECTED);
      }
    }
    const result = await tx.select().from(profiles).where(eq(profiles.userId, userId)).limit(1);

    if (result.length > 0) {
      // A list replaces the stored one whole, so it is checked against the list it started from.
      if (
        (fields.researchInterests !== undefined && expectedResearchInterests === undefined) ||
        (fields.links !== undefined && expectedLinks === undefined)
      ) {
        throw AppError.badRequest(
          "A list saved to an existing profile needs the list its edit started from",
        );
      }
      // The org name is set once at registration, not synced here. A deleted profile is not
      // matched, so a save that waited on the deletion's row lock cannot write over the scrub.
      // A list sent with the list its edit started from is written only while that is still
      // the stored one, order included, and a pick only while the affiliation and identifier it
      // started from are.
      const affiliationRor =
        fields.affiliation !== undefined && trustedRor === undefined
          ? { affiliationRor: rorKeptWhileAffiliationUnchanged(fields.affiliation) }
          : {};
      const updated = await tx
        .update(profiles)
        .set({ ...fields, ...affiliationRor, ...trustedColumns })
        .where(
          and(
            eq(profiles.userId, userId),
            isNull(profiles.deletedAt),
            trusted ? eq(profiles.activated, true) : undefined,
            fields.researchInterests !== undefined && expectedResearchInterests !== undefined
              ? eq(profiles.researchInterests, expectedResearchInterests)
              : undefined,
            fields.links !== undefined && expectedLinks !== undefined
              ? eq(profiles.links, expectedLinks)
              : undefined,
            picked ? stillHolds(profiles.affiliation, picked.expectedAffiliation) : undefined,
            picked ? stillHolds(profiles.affiliationRor, picked.expectedAffiliationRor) : undefined,
          ),
        )
        .returning({ userId: profiles.userId });
      if (updated.length === 0) {
        // Read again here, after the update waited on any lock, to say which it was.
        const current = await tx
          .select({ deletedAt: profiles.deletedAt, activated: profiles.activated })
          .from(profiles)
          .where(eq(profiles.userId, userId));
        if (current.length === 0 || current[0].deletedAt !== null) {
          throw AppError.notFound("This account has been deleted");
        }
        if (imported && current[0].activated !== true) {
          throw AppError.forbidden("A deactivated profile cannot import from ORCID");
        }
        if (picked && current[0].activated !== true) {
          throw AppError.forbidden("A deactivated profile cannot change its affiliation");
        }
        if (picked) {
          throw AppError.conflict(
            "The affiliation was changed since this pick started, so it was not saved",
            ErrorCodes.AFFILIATION_CHANGED,
          );
        }
        throw AppError.conflict(
          "The list was changed since this edit started, so the change was not saved",
        );
      }
    } else {
      if (trusted) {
        throw AppError.notFound("User profile not found", ErrorCodes.USER_PROFILE_NOT_FOUND);
      }
      const { firstName, lastName } = fields;
      if (!firstName || !lastName) {
        throw AppError.badRequest("A first and last name are needed to create a profile");
      }

      await tx.insert(profiles).values({
        ...fields,
        ...trustedColumns,
        firstName,
        lastName,
        userId,
      });

      await syncPersonalOrganizationName(tx, {
        id: userId,
        name: `${firstName} ${lastName}`,
      });
    }

    return {
      firstName: fields.firstName,
      lastName: fields.lastName,
      bio: fields.bio,
      activated: fields.activated,
    };
  }

  async findUserProfile(userId: string): Promise<Result<UserProfileWithFieldsDto | null>> {
    return tryCatch(async () => {
      const result = await this.database
        .select({
          firstName: getAnonymizedFirstName(),
          lastName: getAnonymizedLastName(),
          bio: getAnonymizedBio(),
          activated: profiles.activated,
          avatarUrl: getAnonymizedAvatarUrl(),
          position: getAnonymizedPosition(),
          affiliation: getAnonymizedAffiliation(),
          affiliationRor: getAnonymizedAffiliationRor(),
          country: getAnonymizedCountry(),
          links: getAnonymizedLinks(),
          researchInterests: getAnonymizedResearchInterests(),
          orcidImportedAt: getAnonymizedOrcidImportedAt(),
        })
        .from(profiles)
        .where(eq(profiles.userId, userId))
        .limit(1);

      if (result.length === 0) {
        return null;
      }

      return {
        firstName: result[0].firstName,
        lastName: result[0].lastName,
        bio: result[0].bio,
        activated: result[0].activated,
        avatarUrl: result[0].avatarUrl,
        position: result[0].position,
        affiliation: result[0].affiliation,
        affiliationRor: result[0].affiliationRor,
        country: result[0].country,
        links: result[0].links,
        researchInterests: result[0].researchInterests,
        orcidImportedAt: result[0].orcidImportedAt?.toISOString() ?? null,
      } as UserProfileWithFieldsDto;
    });
  }

  /**
   * Returns when the user last opened the "What's new" panel, or null if they
   * never have (or have no profile yet) — null means everything is unread.
   */
  async findWhatsNewLastSeen(userId: string): Promise<Result<Date | null>> {
    return tryCatch(async () => {
      const result = await this.database
        .select({ whatsNewLastSeenAt: profiles.whatsNewLastSeenAt })
        .from(profiles)
        .where(eq(profiles.userId, userId))
        .limit(1);

      return result.length > 0 ? result[0].whatsNewLastSeenAt : null;
    });
  }

  /**
   * Stamps the user's "What's new" last-seen timestamp to now, clearing the unread indicator
   * across their devices. Returns the new timestamp (null if the user has no profile row).
   */
  async markWhatsNewSeen(userId: string): Promise<Result<Date | null>> {
    return tryCatch(async () => {
      const result = await this.database
        .update(profiles)
        .set({ whatsNewLastSeenAt: sql`now() AT TIME ZONE 'UTC'` })
        .where(eq(profiles.userId, userId))
        .returning({ whatsNewLastSeenAt: profiles.whatsNewLastSeenAt });

      return result.length > 0 ? result[0].whatsNewLastSeenAt : null;
    });
  }

  /** Activates a deactivated profile again, which unmasks its name. False when it was active. */
  async reactivateProfile(tx: DbOrTx, userId: string): Promise<boolean> {
    const reactivated = await tx
      .update(profiles)
      .set({ activated: true })
      .where(and(eq(profiles.userId, userId), eq(profiles.activated, false)))
      .returning({ userId: profiles.userId });
    return reactivated.length > 0;
  }
}
