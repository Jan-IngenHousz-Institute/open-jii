import { Controller, Inject, Logger } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { Session } from "@thallesp/nestjs-better-auth";
import type { UserSession } from "@thallesp/nestjs-better-auth";

import { FEATURE_FLAGS } from "@repo/analytics";
import { organizationContract } from "@repo/api/domains/organization/organization.contract";
import type { OrganizationDirectoryQuery } from "@repo/api/domains/organization/organization.schema";

import { formatDates, formatDatesList } from "../../common/utils/date-formatter";
import { throwOrpcFailure } from "../../common/utils/orpc-fp";
import { GetOrganizationDeletionBlockersUseCase } from "../application/use-cases/get-organization-deletion-blockers/get-organization-deletion-blockers";
import { GetOrganizationUseCase } from "../application/use-cases/get-organization/get-organization";
import { ListGranteeTeamsUseCase } from "../application/use-cases/list-grantee-teams/list-grantee-teams";
import { ListMyOrganizationsUseCase } from "../application/use-cases/list-my-organizations/list-my-organizations";
import { ListOrganizationMembersUseCase } from "../application/use-cases/list-organization-members/list-organization-members";
import { ListOrganizationResourcesUseCase } from "../application/use-cases/list-organization-resources/list-organization-resources";
import { ListOrganizationTeamGrantsUseCase } from "../application/use-cases/list-organization-team-grants/list-organization-team-grants";
import { ListOrganizationTeamsUseCase } from "../application/use-cases/list-organization-teams/list-organization-teams";
import { ListOrganizationsUseCase } from "../application/use-cases/list-organizations/list-organizations";
import { SetOrganizationProfileDisplayUseCase } from "../application/use-cases/set-organization-profile-display/set-organization-profile-display";
import { ANALYTICS_PORT } from "../core/ports/analytics.port";
import type { AnalyticsPort } from "../core/ports/analytics.port";

@Controller()
export class OrganizationController {
  private readonly logger = new Logger(OrganizationController.name);

  constructor(
    @Inject(ANALYTICS_PORT)
    private readonly analyticsPort: AnalyticsPort,
    private readonly listOrganizationsUseCase: ListOrganizationsUseCase,
    private readonly listMyOrganizationsUseCase: ListMyOrganizationsUseCase,
    private readonly getOrganizationUseCase: GetOrganizationUseCase,
    private readonly listOrganizationResourcesUseCase: ListOrganizationResourcesUseCase,
    private readonly listOrganizationMembersUseCase: ListOrganizationMembersUseCase,
    private readonly listOrganizationTeamsUseCase: ListOrganizationTeamsUseCase,
    private readonly listOrganizationTeamGrantsUseCase: ListOrganizationTeamGrantsUseCase,
    private readonly listGranteeTeamsUseCase: ListGranteeTeamsUseCase,
    private readonly getOrganizationDeletionBlockersUseCase: GetOrganizationDeletionBlockersUseCase,
    private readonly setOrganizationProfileDisplayUseCase: SetOrganizationProfileDisplayUseCase,
  ) {}

  /**
   * Build the session user's directory handler. It returns all matching organizations
   * and converts failed Results to ORPCError responses.
   */
  @Implement(organizationContract.listOrganizations)
  listOrganizations(@Session() session: UserSession) {
    return implement(organizationContract.listOrganizations).handler(({ input }) =>
      listOrganizations(this.listOrganizationsUseCase, session.user.id, input, this.logger),
    );
  }

  @Implement(organizationContract.listMyOrganizations)
  listMyOrganizations(@Session() session: UserSession) {
    return implement(organizationContract.listMyOrganizations).handler(async () => {
      const result = await this.listMyOrganizationsUseCase.execute(session.user.id);

      if (result.isSuccess()) {
        return result.value;
      }

      return throwOrpcFailure(result, this.logger);
    });
  }

  @Implement(organizationContract.setOrganizationProfileDisplay)
  setOrganizationProfileDisplay(@Session() session: UserSession) {
    return implement(organizationContract.setOrganizationProfileDisplay).handler(
      async ({ input }) => {
        const result = await this.setOrganizationProfileDisplayUseCase.execute(
          input.id,
          session.user.id,
          input.showOnProfile,
        );

        if (result.isSuccess()) {
          return result.value;
        }

        return throwOrpcFailure(result, this.logger);
      },
    );
  }

  @Implement(organizationContract.getOrganization)
  getOrganization(@Session() session: UserSession) {
    return implement(organizationContract.getOrganization).handler(async ({ input }) => {
      const result = await this.getOrganizationUseCase.execute(input.id, session.user.id);

      if (result.isSuccess()) {
        return formatDates(result.value);
      }

      return throwOrpcFailure(result, this.logger);
    });
  }

  @Implement(organizationContract.getOrganizationDeletionBlockers)
  getOrganizationDeletionBlockers(@Session() session: UserSession) {
    return implement(organizationContract.getOrganizationDeletionBlockers).handler(
      async ({ input }) => {
        const result = await this.getOrganizationDeletionBlockersUseCase.execute(
          input.id,
          session.user.id,
        );

        if (result.isSuccess()) {
          return result.value;
        }

        return throwOrpcFailure(result, this.logger);
      },
    );
  }

  @Implement(organizationContract.listOrganizationResources)
  listOrganizationResources(@Session() session: UserSession) {
    return implement(organizationContract.listOrganizationResources).handler(async ({ input }) => {
      const result = await this.listOrganizationResourcesUseCase.execute(input.id, session.user.id);
      const isCalibrationEnabled = await this.analyticsPort.isFeatureFlagEnabled(
        FEATURE_FLAGS.CALIBRATION,
        session.user,
      );

      // Calibration is flagged off for most people, and a row would open a page that is
      // not there for them; its count goes to zero with the rows so no header promises one.
      if (result.isSuccess()) {
        const { resources, totals } = result.value;
        return {
          resources: formatDatesList(
            isCalibrationEnabled
              ? resources
              : resources.filter((resource) => resource.type !== "calibration_definition"),
          ),
          totals: isCalibrationEnabled ? totals : { ...totals, calibration_definition: 0 },
        };
      }

      return throwOrpcFailure(result, this.logger);
    });
  }

  @Implement(organizationContract.listOrganizationMembers)
  listOrganizationMembers(@Session() session: UserSession) {
    return implement(organizationContract.listOrganizationMembers).handler(async ({ input }) => {
      const result = await this.listOrganizationMembersUseCase.execute(input.id, session.user.id);

      if (result.isSuccess()) {
        return { members: formatDatesList(result.value.members) };
      }

      return throwOrpcFailure(result, this.logger);
    });
  }

  @Implement(organizationContract.listOrganizationTeams)
  listOrganizationTeams(@Session() session: UserSession) {
    return implement(organizationContract.listOrganizationTeams).handler(async ({ input }) => {
      const result = await this.listOrganizationTeamsUseCase.execute(input.id, session.user.id);

      if (result.isSuccess()) {
        return formatDatesList(result.value);
      }

      return throwOrpcFailure(result, this.logger);
    });
  }

  @Implement(organizationContract.listOrganizationTeamGrants)
  listOrganizationTeamGrants(@Session() session: UserSession) {
    return implement(organizationContract.listOrganizationTeamGrants).handler(async ({ input }) => {
      const result = await this.listOrganizationTeamGrantsUseCase.execute(
        input.id,
        session.user.id,
      );

      if (result.isSuccess()) {
        return result.value;
      }

      return throwOrpcFailure(result, this.logger);
    });
  }

  @Implement(organizationContract.listGranteeTeams)
  listGranteeTeams(@Session() session: UserSession) {
    return implement(organizationContract.listGranteeTeams).handler(async ({ input }) => {
      const result = await this.listGranteeTeamsUseCase.execute(
        session.user.id,
        input.resourceType,
        input.id,
      );

      if (result.isSuccess()) {
        return result.value;
      }

      return throwOrpcFailure(result, this.logger);
    });
  }
}

export async function listOrganizations(
  list: ListOrganizationsUseCase,
  userId: string,
  input: OrganizationDirectoryQuery,
  logger: Logger,
) {
  const result = await list.execute(userId, {
    search: input.search,
    scope: input.scope,
    sort: input.sort,
    types: input.type,
  });
  return result.isSuccess() ? result.value : throwOrpcFailure(result, logger);
}
