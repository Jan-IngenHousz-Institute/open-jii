import { Injectable, Logger } from "@nestjs/common";

import type {
  TransferResourceResponse,
  TransferableResourceType,
} from "@repo/api/domains/sharing/transfer-org/sharing-transfer-org.schema";
import { isPersonalOrgSlug } from "@repo/database";

import { AuthorizationService } from "../../../../authorization/authorization.service";
import { ErrorCodes } from "../../../../common/utils/error-codes";
import { Result, failure, success } from "../../../../common/utils/fp-utils";
import { NotificationDispatchService } from "../../../../notifications/application/services/notification-dispatch.service";
import { SharingRepository } from "../../../core/repositories/sharing.repository";
import { TransferRefusal } from "../../../core/transfer-refusal";
import type { TransferredResource } from "../../../core/transfer-refusal";

/**
 * Move a resource from the organization that owns it to another one.
 *
 * Two things have to be true, and the second is the one that matters: the caller
 * must have full control of the resource (`can(manage)`), **and** authority over
 * the organization losing it — owner or admin there, or, on a resource whose
 * organization has no living owner left, whatever grant still gives them control.
 * Without that second half any "Can edit" collaborator could walk off with
 * somebody else's work into their own workspace, and revoking a grant is
 * `share`-gated, so the organization would have no way back in.
 *
 * The target is any organization the caller belongs to, their own personal
 * workspace included. There is no acceptance step on that side: members may
 * already create resources there, and a transfer in is the same act.
 *
 * A phone's own device never moves: it stands for one person's app install, and
 * the app finds it again by its creator, not its organization.
 */
@Injectable()
export class TransferResourceOrgUseCase {
  private readonly logger = new Logger(TransferResourceOrgUseCase.name);

  constructor(
    private readonly authz: AuthorizationService,
    private readonly repo: SharingRepository,
    private readonly notifications: NotificationDispatchService,
  ) {}

  async execute(
    userId: string,
    resourceType: TransferableResourceType,
    resourceId: string,
    targetOrganizationId: string,
  ): Promise<Result<TransferResourceResponse>> {
    const resource = { resourceType, resourceId };

    const decision = await this.authz.can(userId, { resourceType, resourceId, action: "manage" });
    if (!decision.allow) {
      return failure(
        decision.reason === "not-found"
          ? TransferRefusal.notFound(resource)
          : TransferRefusal.notManager(resource),
      );
    }

    if (resourceType === "device") {
      const isPhone = await this.repo.isPhoneDevice(resourceId);
      if (isPhone.isFailure()) {
        return failure(isPhone.error);
      }
      if (isPhone.value) {
        return failure(TransferRefusal.phoneDevice(resource));
      }
    }

    // The organization the decision was resolved against, never a second read:
    // between the two the resource could have moved, and the transfer would then
    // be authorized against an owner it no longer has.
    const sourceOrganizationId = decision.organizationId;
    if (sourceOrganizationId === targetOrganizationId) {
      return failure(TransferRefusal.sameOrganization(resource, targetOrganizationId));
    }

    if (!(await this.authz.canTransferOut(userId, sourceOrganizationId))) {
      return failure(TransferRefusal.notSourceAdmin(resource));
    }

    // Membership, not a role: a member can create resources in the organization,
    // so they can bring one in. Their own personal workspace qualifies — it is
    // the destination the rescue case relies on.
    if (!(await this.authz.isOrgMember(userId, targetOrganizationId))) {
      return failure(TransferRefusal.notTargetMember(resource, targetOrganizationId));
    }

    // Read before the move: a device's move deletes the grants of the old
    // organization's members, and they are among the people to tell.
    const members = await this.repo.listMemberIds(resourceType, resourceId, sourceOrganizationId);

    const transferred = await this.repo.transferToOrganization({
      resourceType,
      resourceId,
      sourceOrganizationId,
      targetOrganizationId,
      userId,
      // Re-asked on the transaction's own handle, once its locks are held: the gate
      // above read a world that anyone holding `share` could still change.
      reauthorize: async (tx) =>
        (await this.authz.can(userId, { resourceType, resourceId, action: "manage" }, tx)).allow,
    });
    if (transferred.isFailure()) {
      return failure(transferred.error);
    }

    await this.notify(userId, resource, members, targetOrganizationId);

    this.logger.log({
      msg: "Transferred a resource to another organization",
      operation: "transfer-resource-organization",
      resourceType,
      resourceId,
      sourceOrganizationId,
      targetOrganizationId,
      userId,
      ...transferred.value,
    });

    return success({ resourceType, resourceId, organizationId: targetOrganizationId });
  }

  /**
   * Tell everyone the move takes something from: the losing organization's owners
   * and the holders of a user grant, read before the move. A failure here leaves
   * the move standing.
   */
  private async notify(
    actorId: string,
    { resourceType, resourceId }: TransferredResource,
    members: Result<string[]>,
    targetOrganizationId: string,
  ): Promise<void> {
    const [name, organization] = await Promise.all([
      this.repo.findResourceName(resourceType, resourceId),
      this.repo.findOrganization(targetOrganizationId),
    ]);

    if (
      members.isFailure() ||
      name.isFailure() ||
      name.value === null ||
      organization.isFailure() ||
      organization.value === null
    ) {
      const failed = [members, name, organization].find((result) => result.isFailure());
      this.logger.error({
        msg: "Could not read who had access or what to call it, nobody was notified of the move",
        errorCode: ErrorCodes.INTERNAL_SERVER_ERROR,
        operation: "transfer-resource-organization",
        resourceType,
        resourceId,
        ...(failed?.isFailure() ? { error: failed.error } : {}),
      });
      return;
    }

    const dispatched = await this.notifications.dispatch({
      type: "resource_moved_organization",
      recipientIds: members.value,
      actorId,
      resource: { type: resourceType, id: resourceId },
      params: {
        resourceName: name.value,
        organizationName: organization.value.name,
        organizationKind: isPersonalOrgSlug(organization.value.slug) ? "personal" : "organization",
      },
    });

    if (dispatched.isFailure()) {
      this.logger.error({
        msg: "Failed to notify members, the resource was still moved",
        errorCode: ErrorCodes.INTERNAL_SERVER_ERROR,
        operation: "transfer-resource-organization",
        resourceType,
        resourceId,
        error: dispatched.error,
      });
    }
  }
}
