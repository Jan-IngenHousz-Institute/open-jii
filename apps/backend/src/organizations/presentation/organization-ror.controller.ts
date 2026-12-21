import { Controller, Logger, UseGuards } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { Implement } from "@orpc/nest";
import { implement } from "@orpc/server";
import { Session } from "@thallesp/nestjs-better-auth";
import type { UserSession } from "@thallesp/nestjs-better-auth";

import { organizationContract } from "@repo/api/domains/organization/organization.contract";

import { SignedInUserThrottlerGuard } from "../../common/guards/signed-in-user-throttler.guard";
import { formatDates } from "../../common/utils/date-formatter";
import { throwOrpcFailure } from "../../common/utils/orpc-fp";
import { GetRorOrganizationUseCase } from "../application/use-cases/get-ror-organization/get-ror-organization";
import { LinkOrganizationRorUseCase } from "../application/use-cases/link-organization-ror/link-organization-ror";
import { SearchRorOrganizationsUseCase } from "../application/use-cases/search-ror-organizations/search-ror-organizations";
import { UnlinkOrganizationRorUseCase } from "../application/use-cases/unlink-organization-ror/unlink-organization-ror";

@Controller()
export class OrganizationRorController {
  private readonly logger = new Logger(OrganizationRorController.name);

  constructor(
    private readonly searchRorOrganizationsUseCase: SearchRorOrganizationsUseCase,
    private readonly getRorOrganizationUseCase: GetRorOrganizationUseCase,
    private readonly linkOrganizationRorUseCase: LinkOrganizationRorUseCase,
    private readonly unlinkOrganizationRorUseCase: UnlinkOrganizationRorUseCase,
  ) {}

  @Implement(organizationContract.searchRorOrganizations)
  @UseGuards(SignedInUserThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  searchRorOrganizations() {
    return implement(organizationContract.searchRorOrganizations).handler(async ({ input }) => {
      const result = await this.searchRorOrganizationsUseCase.execute(input.query, {
        fresh: input.fresh === "true",
      });

      if (result.isSuccess()) {
        return { organizations: result.value };
      }

      return throwOrpcFailure(result, this.logger);
    });
  }

  @Implement(organizationContract.getRorOrganization)
  @UseGuards(SignedInUserThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  getRorOrganization() {
    return implement(organizationContract.getRorOrganization).handler(async ({ input }) => {
      const result = await this.getRorOrganizationUseCase.execute(input.rorId);

      if (result.isSuccess()) {
        return result.value;
      }

      return throwOrpcFailure(result, this.logger);
    });
  }

  @Implement(organizationContract.linkOrganizationRor)
  @UseGuards(SignedInUserThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  linkOrganizationRor(@Session() session: UserSession) {
    return implement(organizationContract.linkOrganizationRor).handler(async ({ input }) => {
      const result = await this.linkOrganizationRorUseCase.execute(
        input.id,
        session.user.id,
        input.rorId,
        input.fill,
        input.shown,
      );

      if (result.isSuccess()) {
        return formatDates(result.value);
      }

      return throwOrpcFailure(result, this.logger);
    });
  }

  @Implement(organizationContract.unlinkOrganizationRor)
  unlinkOrganizationRor(@Session() session: UserSession) {
    return implement(organizationContract.unlinkOrganizationRor).handler(async ({ input }) => {
      const result = await this.unlinkOrganizationRorUseCase.execute(input.id, session.user.id);

      if (result.isSuccess()) {
        return formatDates(result.value);
      }

      return throwOrpcFailure(result, this.logger);
    });
  }
}
