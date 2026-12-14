import { Controller, Logger, UseGuards } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { Implement, implement } from "@orpc/nest";

import { rorContract } from "@repo/api/domains/ror/ror.contract";

import { SignedInUserThrottlerGuard } from "../../common/guards/signed-in-user-throttler.guard";
import { throwOrpcFailure } from "../../common/utils/orpc-fp";
import { GetRorOrganizationUseCase } from "../application/use-cases/get-ror-organization/get-ror-organization";
import { SearchRorOrganizationsUseCase } from "../application/use-cases/search-ror-organizations/search-ror-organizations";

@Controller()
export class RorController {
  private readonly logger = new Logger(RorController.name);

  constructor(
    private readonly searchRorOrganizationsUseCase: SearchRorOrganizationsUseCase,
    private readonly getRorOrganizationUseCase: GetRorOrganizationUseCase,
  ) {}

  @Implement(rorContract.searchRorOrganizations)
  @UseGuards(SignedInUserThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  searchRorOrganizations() {
    return implement(rorContract.searchRorOrganizations).handler(async ({ input }) => {
      const result = await this.searchRorOrganizationsUseCase.execute(input.query);

      if (result.isSuccess()) {
        return { organizations: result.value };
      }

      return throwOrpcFailure(result, this.logger);
    });
  }

  @Implement(rorContract.getRorOrganization)
  @UseGuards(SignedInUserThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  getRorOrganization() {
    return implement(rorContract.getRorOrganization).handler(async ({ input }) => {
      const result = await this.getRorOrganizationUseCase.execute(input.rorId);

      if (result.isSuccess()) {
        return result.value;
      }

      return throwOrpcFailure(result, this.logger);
    });
  }
}
