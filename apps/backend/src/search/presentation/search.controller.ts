import { Controller, Inject, Logger } from "@nestjs/common";
import { Implement } from "@orpc/nest";
import { implement } from "@orpc/server";
import { Session } from "@thallesp/nestjs-better-auth";
import type { UserSession } from "@thallesp/nestjs-better-auth";

import { FEATURE_FLAGS } from "@repo/analytics";
import { searchContract } from "@repo/api/domains/search/search.contract";

import { throwOrpcFailure } from "../../common/utils/orpc-fp";
import { GlobalSearchUseCase } from "../application/use-cases/global-search/global-search";
import { ANALYTICS_PORT } from "../core/ports/analytics.port";
import type { AnalyticsPort } from "../core/ports/analytics.port";
import { ResourceListService } from "./resource-list.service";

@Controller()
export class SearchController {
  private readonly logger = new Logger(SearchController.name);

  constructor(
    @Inject(ANALYTICS_PORT)
    private readonly analyticsPort: AnalyticsPort,
    private readonly globalSearchUseCase: GlobalSearchUseCase,
    private readonly lists: ResourceListService,
  ) {}

  private listInput<T extends { query?: string; view: string }>({
    query,
    view: _view,
    ...filters
  }: T) {
    return { ...filters, search: query };
  }

  @Implement(searchContract.globalSearch)
  globalSearch(@Session() session: UserSession) {
    return implement(searchContract.globalSearch).handler(async ({ input }) => {
      const { view } = input;
      const userId = session.user.id;
      switch (view) {
        case "experiment":
          return { view, data: await this.lists.experiments(userId, this.listInput(input)) };
        case "protocol":
          return { view, data: await this.lists.protocols(userId, this.listInput(input)) };
        case "macro":
          return { view, data: await this.lists.macros(userId, this.listInput(input)) };
        case "workbook":
          return { view, data: await this.lists.workbooks(userId, this.listInput(input)) };
        case "organization":
          return { view, data: await this.lists.organizations(userId, this.listInput(input)) };
        case "device":
          return { view, data: await this.lists.devices(userId, this.listInput(input)) };
      }

      const isCalibrationEnabled = await this.analyticsPort.isFeatureFlagEnabled(
        FEATURE_FLAGS.CALIBRATION,
        session.user,
      );

      const result = await this.globalSearchUseCase.execute(
        userId,
        input.query,
        input.limit,
        isCalibrationEnabled,
        { types: input.types, excludeTypes: input.excludeTypes, sort: input.sort },
      );

      if (result.isSuccess()) {
        return result.value;
      }

      return throwOrpcFailure(result, this.logger, "globalSearch");
    });
  }
}
