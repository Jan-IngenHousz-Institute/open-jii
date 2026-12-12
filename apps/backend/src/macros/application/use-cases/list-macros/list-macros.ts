import { Injectable } from "@nestjs/common";

import { ActivityListing } from "../../../../metrics/application/activity-listing";
import { ResourceMetricsService } from "../../../../metrics/application/resource-metrics.service";
import type { MacroDto } from "../../../core/models/macro.model";
import { MacroRepository } from "../../../core/repositories/macro.repository";
import type { MacroFilter } from "../../../core/repositories/macro.repository";

@Injectable()
export class ListMacrosUseCase extends ActivityListing<
  MacroFilter,
  MacroDto,
  MacroDto & { compatibleProtocolCount: number }
> {
  constructor(repository: MacroRepository, metrics: ResourceMetricsService) {
    super("macro", repository, metrics);
  }
}
