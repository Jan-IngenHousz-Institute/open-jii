import { forwardRef, Module } from "@nestjs/common";

import { DatabricksAdapter } from "../common/modules/databricks/databricks.adapter";
import { DatabricksModule } from "../common/modules/databricks/databricks.module";
import { EmailAdapter } from "../common/modules/email/services/email.adapter";
import { EmailModule } from "../common/modules/email/services/email.module";
import { MailchimpAdapter } from "../common/modules/mailchimp/mailchimp.adapter";
import { MailchimpModule } from "../common/modules/mailchimp/mailchimp.module";
import { ExperimentModule } from "../experiments/experiment.module";
import { NEWSLETTER_PORT } from "../newsletter/core/ports/newsletter.port";
import { NotificationModule } from "../notifications/notification.module";
import { AcceptPendingInvitationsUseCase } from "./application/use-cases/accept-pending-invitations/accept-pending-invitations";
import { CreateInvitationUseCase } from "./application/use-cases/create-invitation/create-invitation";
import { CreateUserProfileUseCase } from "./application/use-cases/create-user-profile/create-user-profile";
import { DeleteUserUseCase } from "./application/use-cases/delete-user/delete-user";
import { GetDeletionBlockersUseCase } from "./application/use-cases/get-deletion-blockers/get-deletion-blockers";
import { GetInvitationsUseCase } from "./application/use-cases/get-invitations/get-invitations";
import { GetUserProfileUseCase } from "./application/use-cases/get-user-profile/get-user-profile";
import { GetUserUseCase } from "./application/use-cases/get-user/get-user";
import { GetUsersMetadataUseCase } from "./application/use-cases/get-users-metadata/get-users-metadata";
import { GetWhatsNewSeenUseCase } from "./application/use-cases/get-whats-new-seen/get-whats-new-seen";
import { MarkWhatsNewSeenUseCase } from "./application/use-cases/mark-whats-new-seen/mark-whats-new-seen";
import { NotifyAppConnectionUseCase } from "./application/use-cases/notify-app-connection/notify-app-connection";
import { NotifyCredentialAddedUseCase } from "./application/use-cases/notify-credential-added/notify-credential-added";
import { NotifyPendingOrganizationInvitationsUseCase } from "./application/use-cases/notify-pending-organization-invitations/notify-pending-organization-invitations";
import { ReactivateProfileUseCase } from "./application/use-cases/reactivate-profile/reactivate-profile";
import { RevokeInvitationUseCase } from "./application/use-cases/revoke-invitation/revoke-invitation";
import { SearchUsersUseCase } from "./application/use-cases/search-users/search-users";
import { DATABRICKS_PORT } from "./core/ports/databricks.port";
import { EMAIL_PORT } from "./core/ports/email.port";
import { InvitationRepository } from "./core/repositories/user-invitation.repository";
import { UserRepository } from "./core/repositories/user.repository";
import { AccountSecurityAuthHook } from "./presentation/hooks/account-security-auth.hook";
import { AppConnectionAuthHook } from "./presentation/hooks/app-connection-auth.hook";
import { SignInMethodsAuthHook } from "./presentation/hooks/sign-in-methods-auth.hook";
import { UserAuthHook } from "./presentation/hooks/user-auth.hook";
import { OAuthMetadataController } from "./presentation/oauth-metadata.controller";
import { InvitationController } from "./presentation/user-invitation.controller";
import { UserWebhookController } from "./presentation/user-webhook.controller";
// Controllers
import { UserController } from "./presentation/user.controller";
import { WhatsNewController } from "./presentation/whats-new.controller";

@Module({
  imports: [
    DatabricksModule,
    EmailModule,
    MailchimpModule,
    NotificationModule,
    forwardRef(() => ExperimentModule),
  ],
  controllers: [
    UserController,
    UserWebhookController,
    InvitationController,
    WhatsNewController,
    OAuthMetadataController,
  ],
  providers: [
    // Repositories
    UserRepository,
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
      provide: NEWSLETTER_PORT,
      useExisting: MailchimpAdapter,
    },

    // Use case providers
    DeleteUserUseCase,
    GetDeletionBlockersUseCase,
    GetUserUseCase,
    SearchUsersUseCase,
    CreateUserProfileUseCase,
    GetUserProfileUseCase,
    GetUsersMetadataUseCase,
    GetWhatsNewSeenUseCase,
    MarkWhatsNewSeenUseCase,
    ReactivateProfileUseCase,
    AcceptPendingInvitationsUseCase,
    NotifyPendingOrganizationInvitationsUseCase,
    NotifyCredentialAddedUseCase,
    NotifyAppConnectionUseCase,
    CreateInvitationUseCase,
    GetInvitationsUseCase,
    RevokeInvitationUseCase,

    // Auth hooks
    UserAuthHook,
    AccountSecurityAuthHook,
    AppConnectionAuthHook,
    SignInMethodsAuthHook,
  ],
  exports: [
    UserRepository,
    GetUsersMetadataUseCase,
    InvitationRepository,
    CreateInvitationUseCase,
    GetInvitationsUseCase,
    RevokeInvitationUseCase,
  ],
})
export class UserModule {}
