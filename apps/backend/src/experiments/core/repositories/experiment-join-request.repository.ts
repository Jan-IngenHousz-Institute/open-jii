import { Injectable, Inject } from "@nestjs/common";

import { and, desc, eq, experimentJoinRequests, profiles, users } from "@repo/database";
import type { DatabaseInstance, DbOrTx } from "@repo/database";

import { Result, tryCatch } from "../../../common/utils/fp-utils";
import {
  getAnonymizedFirstName,
  getAnonymizedLastName,
  getAnonymizedEmail,
  getAnonymizedAvatarUrl,
} from "../../../common/utils/profile-anonymization";
import { findResourceAdminIds } from "../../../sharing/core/resource-staffing";
import { insertJoinGrant } from "../join-grant";
import type {
  ExperimentJoinRequestDto,
  JoinRequestStatus,
} from "../models/experiment-join-request.model";

export type ApproveJoinRequestOutcome =
  | { outcome: "approved"; request: ExperimentJoinRequestDto }
  | { outcome: "not-pending" };

const joinRequestSelectFields = {
  id: experimentJoinRequests.id,
  experimentId: experimentJoinRequests.experimentId,
  message: experimentJoinRequests.message,
  status: experimentJoinRequests.status,
  decidedBy: experimentJoinRequests.decidedBy,
  decidedAt: experimentJoinRequests.decidedAt,
  createdAt: experimentJoinRequests.createdAt,
  updatedAt: experimentJoinRequests.updatedAt,
  user: {
    id: users.id,
    firstName: getAnonymizedFirstName(),
    lastName: getAnonymizedLastName(),
    email: getAnonymizedEmail(),
    avatarUrl: getAnonymizedAvatarUrl(),
  },
};

@Injectable()
export class ExperimentJoinRequestRepository {
  constructor(
    @Inject("DATABASE")
    private readonly database: DatabaseInstance,
  ) {}

  async create(
    experimentId: string,
    userId: string,
    message: string | undefined,
  ): Promise<Result<ExperimentJoinRequestDto>> {
    return tryCatch(async () => {
      const inserted = await this.database
        .insert(experimentJoinRequests)
        .values({
          experimentId,
          userId,
          message: message ?? null,
        })
        .returning({ id: experimentJoinRequests.id });

      const result = await this.database
        .select(joinRequestSelectFields)
        .from(experimentJoinRequests)
        .innerJoin(users, eq(experimentJoinRequests.userId, users.id))
        .innerJoin(profiles, eq(users.id, profiles.userId))
        .where(eq(experimentJoinRequests.id, inserted[0].id))
        .limit(1);

      return result[0];
    });
  }

  async findPendingByExperimentAndUser(
    experimentId: string,
    userId: string,
  ): Promise<Result<ExperimentJoinRequestDto | null>> {
    return tryCatch(async () => {
      const result = await this.database
        .select(joinRequestSelectFields)
        .from(experimentJoinRequests)
        .innerJoin(users, eq(experimentJoinRequests.userId, users.id))
        .innerJoin(profiles, eq(users.id, profiles.userId))
        .where(
          and(
            eq(experimentJoinRequests.experimentId, experimentId),
            eq(experimentJoinRequests.userId, userId),
            eq(experimentJoinRequests.status, "pending"),
          ),
        )
        .limit(1);

      return result.length > 0 ? result[0] : null;
    });
  }

  async findById(id: string): Promise<Result<ExperimentJoinRequestDto | null>> {
    return tryCatch(async () => {
      const result = await this.database
        .select(joinRequestSelectFields)
        .from(experimentJoinRequests)
        .innerJoin(users, eq(experimentJoinRequests.userId, users.id))
        .innerJoin(profiles, eq(users.id, profiles.userId))
        .where(eq(experimentJoinRequests.id, id))
        .limit(1);

      return result.length > 0 ? result[0] : null;
    });
  }

  async listPendingByExperiment(experimentId: string): Promise<Result<ExperimentJoinRequestDto[]>> {
    return tryCatch(async () => {
      return this.database
        .select(joinRequestSelectFields)
        .from(experimentJoinRequests)
        .innerJoin(users, eq(experimentJoinRequests.userId, users.id))
        .innerJoin(profiles, eq(users.id, profiles.userId))
        .where(
          and(
            eq(experimentJoinRequests.experimentId, experimentId),
            eq(experimentJoinRequests.status, "pending"),
          ),
        )
        .orderBy(desc(experimentJoinRequests.createdAt));
    });
  }

  /**
   * Atomically claim a pending request and ensure the requester has at least the
   * approval tier. The grant insert never overwrites an existing role, so approval
   * cannot demote an administrator and needs no last-staffing guard.
   */
  async approve(
    requestId: string,
    requesterUserId: string,
    experimentId: string,
    decidedBy: string,
  ): Promise<Result<ApproveJoinRequestOutcome>> {
    return tryCatch(async () => {
      const claimed = await this.database.transaction(async (tx) => {
        const updated = await tx
          .update(experimentJoinRequests)
          .set({
            status: "approved",
            decidedBy,
            decidedAt: new Date(),
          })
          .where(
            and(
              eq(experimentJoinRequests.id, requestId),
              eq(experimentJoinRequests.status, "pending"),
            ),
          )
          .returning({ id: experimentJoinRequests.id });

        if (updated.length === 0) {
          return false;
        }

        // Return value ignored on purpose: an approval is decided by its claim on
        // the request above, not by whether the grant row was new. Someone already
        // holding a tier is still approved.
        await insertJoinGrant(tx, {
          experimentId,
          userId: requesterUserId,
          createdBy: decidedBy,
        });

        return true;
      });

      if (!claimed) {
        return { outcome: "not-pending" };
      }

      const result = await this.database
        .select(joinRequestSelectFields)
        .from(experimentJoinRequests)
        .innerJoin(users, eq(experimentJoinRequests.userId, users.id))
        .innerJoin(profiles, eq(users.id, profiles.userId))
        .where(eq(experimentJoinRequests.id, requestId))
        .limit(1);

      return { outcome: "approved", request: result[0] };
    });
  }

  /**
   * Close the user's pending request on `tx`, because the caller just gave them the
   * access they were waiting for by another route. Runs on the caller's transaction:
   * a root-handle write awaited inside it would run on another pooled connection and
   * commit on its own, whether or not the grant does.
   *
   * Conditional on `pending`, so an approval that committed in between is never
   * overwritten. Affecting no rows is the normal case.
   */
  async cancelPendingForUser(
    tx: DbOrTx,
    experimentId: string,
    userId: string,
    decidedBy: string,
  ): Promise<void> {
    await tx
      .update(experimentJoinRequests)
      .set({ status: "cancelled", decidedBy, decidedAt: new Date() })
      .where(
        and(
          eq(experimentJoinRequests.experimentId, experimentId),
          eq(experimentJoinRequests.userId, userId),
          eq(experimentJoinRequests.status, "pending"),
        ),
      );
  }

  async markDecided(
    requestId: string,
    status: Exclude<JoinRequestStatus, "pending">,
    decidedBy: string | null,
  ): Promise<Result<ExperimentJoinRequestDto | null>> {
    return tryCatch(async () => {
      const claimed = await this.database
        .update(experimentJoinRequests)
        .set({
          status,
          decidedBy,
          decidedAt: new Date(),
        })
        .where(
          and(
            eq(experimentJoinRequests.id, requestId),
            eq(experimentJoinRequests.status, "pending"),
          ),
        )
        .returning({ id: experimentJoinRequests.id });
      if (claimed.length === 0) return null;

      const result = await this.database
        .select(joinRequestSelectFields)
        .from(experimentJoinRequests)
        .innerJoin(users, eq(experimentJoinRequests.userId, users.id))
        .innerJoin(profiles, eq(users.id, profiles.userId))
        .where(eq(experimentJoinRequests.id, requestId))
        .limit(1);

      return result[0];
    });
  }

  /** Who can decide a join request on this experiment. */
  async listAdminIds(experimentId: string): Promise<Result<string[]>> {
    return tryCatch(() => findResourceAdminIds(this.database, "experiment", experimentId));
  }
}
