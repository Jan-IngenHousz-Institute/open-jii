import { Injectable } from "@nestjs/common";

import { ActivityListing } from "../../../../metrics/application/activity-listing";
import { ResourceMetricsService } from "../../../../metrics/application/resource-metrics.service";
import type { WorkbookListItemDto } from "../../../core/models/workbook.model";
import { WorkbookRepository } from "../../../core/repositories/workbook.repository";
import type { WorkbookFilter } from "../../../core/repositories/workbook.repository";

@Injectable()
export class ListWorkbooksUseCase extends ActivityListing<WorkbookFilter, WorkbookListItemDto> {
  constructor(repository: WorkbookRepository, metrics: ResourceMetricsService) {
    super("workbook", repository, metrics);
  }
}
