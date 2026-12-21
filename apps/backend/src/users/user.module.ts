import { forwardRef, Module } from "@nestjs/common";

import { SignedInUserThrottlerGuard } from "../common/guards/signed-in-user-throttler.guard";
import { DatabricksAdapter } from "../common/modules/databricks/databricks.adapter";
import { DatabricksModule } from "../common/modules/databricks/databricks.module";
import { EmailAdapter } from "../common/modules/email/services/email.adapter";
import { EmailModule } from "../common/modules/email/services/email.module";
import { OrcidAdapter } from "../common/modules/orcid/orcid.adapter";
import { OrcidModule } from "../common/modules/orcid/orcid.module";
import { RorAdapter } from "../common/modules/ror/ror.adapter";
import { RorModule } from "../common/modules/ror/ror.module";
import { ExperimentModule } from "../experiments/experiment.module";
import { NewsletterQueueModule } from "../newsletter/newsletter-queue.module";
import { NotificationModule } from "../notifications/notification.module";
import { SaveUserProfileService } from "./application/services/save-user-profile/save-user-profile";
import { AcceptPendingInvitationsUseCase } from "./application/use-cases/accept-pending-invitations/accept-pending-invitations";
import { CarryEmailChangeUseCase } from "./application/use-cases/carry-email-change/carry-email-change";
import { CreateInvitationUseCase } from "./application/use-cases/create-invitation/create-invitation";
import { CreateUserProfileUseCase } from "./application/use-cases/create-user-profile/create-user-profile";
import { DeleteUserUseCase } from "./application/use-cases/delete-user/delete-user";
import { GetDeletionBlockersUseCase } from "./application/use-cases/get-deletion-blockers/get-deletion-blockers";
import { GetInvitationsUseCase } from "./application/use-cases/get-invitations/get-invitations";
import { GetOrcidImportUseCase } from "./application/use-cases/get-orcid-import/get-orcid-import";
import { GetUserProfileUseCase } from "./application/use-cases/get-user-profile/get-user-profile";
import { GetUserUseCase } from "./application/use-cases/get-user/get-user";
import { GetWhatsNewSeenUseCase } from "./application/use-cases/get-whats-new-seen/get-whats-new-seen";
import { ImportFromOrcidUseCase } from "./application/use-cases/import-from-orcid/import-from-orcid";
import { MarkWhatsNewSeenUseCase } from "./application/use-cases/mark-whats-new-seen/mark-whats-new-seen";
import { NotifyAppConnectionUseCase } from "./application/use-cases/notify-app-connection/notify-app-connection";
import { NotifyCredentialAddedUseCase } from "./application/use-cases/notify-credential-added/notify-credential-added";
import { NotifyPendingOrganizationInvitationsUseCase } from "./application/use-cases/notify-pending-organization-invitations/notify-pending-organization-invitations";
import { ReactivateProfileUseCase } from "./application/use-cases/reactivate-profile/reactivate-profile";
import { RevokeInvitationUseCase } from "./application/use-cases/revoke-invitation/revoke-invitation";
import { SearchUsersUseCase } from "./application/use-cases/search-users/search-users";
import { SetAffiliationFromRorUseCase } from "./application/use-cases/set-affiliation-from-ror/set-affiliation-from-ror";
import { DATABRICKS_PORT } from "./core/ports/databricks.port";
import { EMAIL_PORT } from "./core/ports/email.port";
import { ORCID_PORT } from "./core/ports/orcid.port";
import { ROR_PORT } from "./core/ports/ror.port";
import { AppConnectionRepository } from "./core/repositories/app-connection.repository";
import { InvitationRepository } from "./core/repositories/user-invitation.repository";
import { UserRepositoryModule } from "./core/repositories/user-repository.module";
import { AccountSecurityAuthHook } from "./presentation/hooks/account-security-auth.hook";
import { AppConnectionAuthHook } from "./presentation/hooks/app-connection-auth.hook";
import { SignInMethodsAuthHook } from "./presentation/hooks/sign-in-methods-auth.hook";
import { UserAuthHook } from "./presentation/hooks/user-auth.hook";
import { OAuthMetadataController } from "./presentation/oauth-metadata.controller";
import { InvitationController } from "./presentation/user-invitation.controller";
// Controllers
import { UserController } from "./presentation/user.controller";
import { WhatsNewController } from "./presentation/whats-new.controller";

@Module({
  imports: [
    DatabricksModule,
    EmailModule,
    NewsletterQueueModule,
    NotificationModule,
    OrcidModule,
    RorModule,
    UserRepositoryModule,
    forwardRef(() => ExperimentModule),
  ],
  controllers: [UserController, InvitationController, WhatsNewController, OAuthMetadataController],
  providers: [
    // Repositories
    AppConnectionRepository,
    InvitationRepository,

    // Ports
    {
      provide: DATABRICKS_PORT,
      useExisting: DatabricksAdapter,
    },
    {
      provide: EMAIL_PORT,
      useExisting: EmailAdapter,
    },
    {
      provide: ORCID_PORT,
      useExisting: OrcidAdapter,
    },
    {
      provide: ROR_PORT,
      useExisting: RorAdapter,
    },

    SaveUserProfileService,
    SignedInUserThrottlerGuard,

    // Use case providers
    DeleteUserUseCase,
    GetDeletionBlockersUseCase,
    GetUserUseCase,
    SearchUsersUseCase,
    CreateUserProfileUseCase,
    GetUserProfileUseCase,
    GetWhatsNewSeenUseCase,
    MarkWhatsNewSeenUseCase,
    ReactivateProfileUseCase,
    AcceptPendingInvitationsUseCase,
    NotifyPendingOrganizationInvitationsUseCase,
    NotifyCredentialAddedUseCase,
    CarryEmailChangeUseCase,
    NotifyAppConnectionUseCase,
    CreateInvitationUseCase,
    GetInvitationsUseCase,
    RevokeInvitationUseCase,
    GetOrcidImportUseCase,
    ImportFromOrcidUseCase,
    SetAffiliationFromRorUseCase,

    // Auth hooks
    UserAuthHook,
    AccountSecurityAuthHook,
    AppConnectionAuthHook,
    SignInMethodsAuthHook,
  ],
  exports: [
    UserRepositoryModule,
    InvitationRepository,
    CreateInvitationUseCase,
    GetInvitationsUseCase,
    RevokeInvitationUseCase,
  ],
})
export class UserModule {}
