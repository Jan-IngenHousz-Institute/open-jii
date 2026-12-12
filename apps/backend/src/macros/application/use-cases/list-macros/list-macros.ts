import { Injectable, Logger } from "@nestjs/common";

import type { Result } from "../../../../common/utils/fp-utils";
import { activityOrder, activityPage } from "../../../../metrics/application/activity-listing";
import type { ActivityPage } from "../../../../metrics/application/activity-listing";
import { ResourceMetricsService } from "../../../../metrics/application/resource-metrics.service";
import { MacroDto } from "../../../core/models/macro.model";
import { MacroRepository, MacroFilter } from "../../../core/repositories/macro.repository";

@Injectable()
export class ListMacrosUseCase {
  private readonly logger = new Logger(ListMacrosUseCase.name);

  constructor(
    private readonly macroRepository: MacroRepository,
    private readonly resourceMetrics: ResourceMetricsService,
  ) {}

  async execute(filter?: MacroFilter): Promise<Result<MacroDto[]>> {
    this.logger.log({
      msg: "Listing macros",
      operation: "listMacros",
      languages: filter?.languages,
      visibilities: filter?.visibilities,
      hasSearch: !!filter?.search,
    });
    const order = await activityOrder(this.resourceMetrics, "macro", filter?.sort);
    return this.macroRepository.findAll(
      filter && { ...filter, sort: order.sort },
      undefined,
      order.totals,
    );
  }

  async executePaginated(
    page: number,
    pageSize: number,
    filter?: MacroFilter,
  ): Promise<Result<ActivityPage<MacroDto & { compatibleProtocolCount: number }>>> {
    this.logger.log({
      msg: "Listing macros",
      operation: "listMacrosPaginated",
      page,
      pageSize,
      languages: filter?.languages,
      visibilities: filter?.visibilities,
      hasSearch: !!filter?.search,
    });
    return activityPage(this.resourceMetrics, "macro", filter?.sort, (activeSort, totals) =>
      this.macroRepository.findPage(
        page,
        pageSize,
        filter && { ...filter, sort: activeSort },
        totals,
      ),
    );
  }
}
