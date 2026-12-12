import { Injectable } from "@nestjs/common";

import { ActivityListing } from "../../../../metrics/application/activity-listing";
import { ResourceMetricsService } from "../../../../metrics/application/resource-metrics.service";
import type { ProtocolDto } from "../../../core/models/protocol.model";
import { ProtocolRepository } from "../../../core/repositories/protocol.repository";
import type { ProtocolListFilter } from "../../../core/repositories/protocol.repository";

@Injectable()
export class ListProtocolsUseCase extends ActivityListing<
  ProtocolListFilter,
  ProtocolDto,
  ProtocolDto & { compatibleMacroCount: number }
> {
  constructor(repository: ProtocolRepository, metrics: ResourceMetricsService) {
    super("protocol", repository, metrics);
  }
}
