import { Module } from "@nestjs/common";

import { SignedInUserThrottlerGuard } from "../common/guards/signed-in-user-throttler.guard";
import { AnalyticsAdapter } from "../common/modules/analytics/analytics.adapter";
import { AnalyticsModule } from "../common/modules/analytics/analytics.module";
import { RorAdapter } from "../common/modules/ror/ror.adapter";
import { RorModule } from "../common/modules/ror/ror.module";
import { ExperimentModule } from "../experiments/experiment.module";
import { IotModule } from "../iot/iot.module";
import { MacroModule } from "../macros/macro.module";
import { NotificationModule } from "../notifications/notification.module";
import { ProtocolModule } from "../protocols/protocol.module";
import { SharingModule } from "../sharing/sharing.module";
import { UserModule } from "../users/user.module";
import { WorkbookModule } from "../workbooks/workbook.module";
import { GetOrganizationDeletionBlockersUseCase } from "./application/use-cases/get-organization-deletion-blockers/get-organization-deletion-blockers";
import { GetOrganizationUseCase } from "./application/use-cases/get-organization/get-organization";
import { GetRorOrganizationUseCase } from "./application/use-cases/get-ror-organization/get-ror-organization";
import { CancelMyOrganizationJoinRequestUseCase } from "./application/use-cases/join-requests/cancel-my-organization-join-request";
import { DecideOrganizationJoinRequestUseCase } from "./application/use-cases/join-requests/decide-organization-join-request";
import { ListOrganizationJoinRequestsUseCase } from "./application/use-cases/join-requests/list-organization-join-requests";
import { RequestJoinOrganizationUseCase } from "./application/use-cases/join-requests/request-join-organization";
import { LinkOrganizationRorUseCase } from "./application/use-cases/link-organization-ror/link-organization-ror";
import { ListGranteeTeamsUseCase } from "./application/use-cases/list-grantee-teams/list-grantee-teams";
import { ListMyOrganizationsUseCase } from "./application/use-cases/list-my-organizations/list-my-organizations";
import { ListOrganizationMembersUseCase } from "./application/use-cases/list-organization-members/list-organization-members";
import { ListOrganizationResourcesUseCase } from "./application/use-cases/list-organization-resources/list-organization-resources";
import { ListOrganizationTeamGrantsUseCase } from "./application/use-cases/list-organization-team-grants/list-organization-team-grants";
import { ListOrganizationTeamsUseCase } from "./application/use-cases/list-organization-teams/list-organization-teams";
import { ListOrganizationsUseCase } from "./application/use-cases/list-organizations/list-organizations";
import { NotifyOrganizationInvitationAcceptedUseCase } from "./application/use-cases/notify-organization-invitation-accepted/notify-organization-invitation-accepted";
import { NotifyOrganizationInviteeUseCase } from "./application/use-cases/notify-organization-invitee/notify-organization-invitee";
import { NotifyOrganizationMemberRemovedUseCase } from "./application/use-cases/notify-organization-member-removed/notify-organization-member-removed";
import { NotifyOrganizationRoleChangedUseCase } from "./application/use-cases/notify-organization-role-changed/notify-organization-role-changed";
import { SearchRorOrganizationsUseCase } from "./application/use-cases/search-ror-organizations/search-ror-organizations";
import { SetOrganizationProfileDisplayUseCase } from "./application/use-cases/set-organization-profile-display/set-organization-profile-display";
import { UnlinkOrganizationRorUseCase } from "./application/use-cases/unlink-organization-ror/unlink-organization-ror";
import { ANALYTICS_PORT } from "./core/ports/analytics.port";
import { ROR_PORT } from "./core/ports/ror.port";
import { OrganizationJoinRequestRepository } from "./core/repositories/organization-join-request.repository";
import { OrganizationRepository } from "./core/repositories/organization.repository";
import { OrganizationAuthHook } from "./presentation/hooks/organization-auth.hook";
import { OrganizationJoinRequestsController } from "./presentation/organization-join-requests.controller";
import { OrganizationRorController } from "./presentation/organization-ror.controller";
import { OrganizationController } from "./presentation/organization.controller";

/**
 * Reads over the Better Auth organization models plus the join-request domain, the
 * two writes on the member model that Better Auth has no path for (approving a join
 * request and admitting a registered user outright), and ROR: searching it, reading a
 * record and linking one. Everything else — the
 * invitation lifecycle above all — is reached from the web through
 * `authClient.organization.*`; the hook class holds the shields that Better Auth's
 * own organization hooks do not fire for.
 *
 * The resource modules and sharing are imported so the showcase delegates to their
 * access-scoped reads rather than re-deriving what a viewer may see.
 */
@Module({
  imports: [
    AnalyticsModule,
    NotificationModule,
    ExperimentModule,
    ProtocolModule,
    MacroModule,
    WorkbookModule,
    IotModule,
    SharingModule,
    UserModule,
    RorModule,
  ],
  controllers: [
    OrganizationController,
    OrganizationJoinRequestsController,
    OrganizationRorController,
  ],
  providers: [
    OrganizationRepository,
    OrganizationJoinRequestRepository,
    {
      provide: ANALYTICS_PORT,
      useExisting: AnalyticsAdapter,
    },
    {
      provide: ROR_PORT,
      useExisting: RorAdapter,
    },
    ListOrganizationsUseCase,
    ListMyOrganizationsUseCase,
    SetOrganizationProfileDisplayUseCase,
    GetOrganizationUseCase,
    GetOrganizationDeletionBlockersUseCase,
    SearchRorOrganizationsUseCase,
    GetRorOrganizationUseCase,
    LinkOrganizationRorUseCase,
    UnlinkOrganizationRorUseCase,
    ListOrganizationResourcesUseCase,
    ListOrganizationMembersUseCase,
    ListOrganizationTeamsUseCase,
    ListOrganizationTeamGrantsUseCase,
    ListGranteeTeamsUseCase,
    RequestJoinOrganizationUseCase,
    ListOrganizationJoinRequestsUseCase,
    CancelMyOrganizationJoinRequestUseCase,
    DecideOrganizationJoinRequestUseCase,
    NotifyOrganizationInviteeUseCase,
    NotifyOrganizationInvitationAcceptedUseCase,
    NotifyOrganizationRoleChangedUseCase,
    NotifyOrganizationMemberRemovedUseCase,
    OrganizationAuthHook,
    SignedInUserThrottlerGuard,
  ],
  // Global search composes the directory read, on the same visibility boundary the
  // listing uses.
  exports: [ListOrganizationsUseCase, OrganizationRepository, ListMyOrganizationsUseCase],
})
export class OrganizationModule {}
