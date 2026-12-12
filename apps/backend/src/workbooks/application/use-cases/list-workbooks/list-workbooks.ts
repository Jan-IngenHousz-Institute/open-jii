import { Injectable, Logger } from "@nestjs/common";

import type { Result } from "../../../../common/utils/fp-utils";
import { activityOrder, activityPage } from "../../../../metrics/application/activity-listing";
import type { ActivityPage } from "../../../../metrics/application/activity-listing";
import { ResourceMetricsService } from "../../../../metrics/application/resource-metrics.service";
import { WorkbookListItemDto } from "../../../core/models/workbook.model";
import { WorkbookRepository, WorkbookFilter } from "../../../core/repositories/workbook.repository";

@Injectable()
export class ListWorkbooksUseCase {
  private readonly logger = new Logger(ListWorkbooksUseCase.name);

  constructor(
    private readonly workbookRepository: WorkbookRepository,
    private readonly resourceMetrics: ResourceMetricsService,
  ) {}

  async execute(filter?: WorkbookFilter): Promise<Result<WorkbookListItemDto[]>> {
    this.logger.log({
      msg: "Listing workbooks",
      operation: "listWorkbooks",
      hasSearch: !!filter?.search,
    });
    const order = await activityOrder(this.resourceMetrics, "workbook", filter?.sort);
    return this.workbookRepository.findAll(
      filter && { ...filter, sort: order.sort },
      undefined,
      order.totals,
    );
  }

  async executePaginated(
    page: number,
    pageSize: number,
    filter?: WorkbookFilter,
  ): Promise<Result<ActivityPage<WorkbookListItemDto>>> {
    this.logger.log({
      msg: "Listing workbooks",
      operation: "listWorkbooksPaginated",
      page,
      pageSize,
      hasSearch: !!filter?.search,
    });
    return activityPage(this.resourceMetrics, "workbook", filter?.sort, (activeSort, totals) =>
      this.workbookRepository.findPage(
        page,
        pageSize,
        filter && { ...filter, sort: activeSort },
        totals,
      ),
    );
  }
}
