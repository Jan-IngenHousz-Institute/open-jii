import { Injectable } from "@nestjs/common";

import type { ProtocolFilter, ProtocolSort } from "@repo/api/domains/protocol/protocol.schema";
import type { ResourceScope } from "@repo/api/shared/listing";

import type { Result } from "../../../../common/utils/fp-utils";
import { activityOrder, activityPage } from "../../../../metrics/application/activity-listing";
import type { ActivityPage } from "../../../../metrics/application/activity-listing";
import { ResourceMetricsService } from "../../../../metrics/application/resource-metrics.service";
import { ProtocolDto } from "../../../core/models/protocol.model";
import type { ProtocolListFilter } from "../../../core/repositories/protocol.repository";
import { ProtocolRepository } from "../../../core/repositories/protocol.repository";

@Injectable()
export class ListProtocolsUseCase {
  constructor(
    private readonly protocolRepository: ProtocolRepository,
    private readonly resourceMetrics: ResourceMetricsService,
  ) {}

  async execute(
    search?: ProtocolFilter,
    scope?: ResourceScope,
    userId?: string,
    sort?: ProtocolSort,
    filter?: ProtocolListFilter,
  ): Promise<Result<ProtocolDto[]>> {
    const order = await activityOrder(this.resourceMetrics, "protocol", sort);
    return this.protocolRepository.findAll(
      search,
      scope,
      userId,
      undefined,
      undefined,
      order.sort,
      filter,
      order.totals,
    );
  }

  async executePaginated(
    page: number,
    pageSize: number,
    search?: ProtocolFilter,
    scope?: ResourceScope,
    userId?: string,
    sort?: ProtocolSort,
    filter?: ProtocolListFilter,
  ): Promise<Result<ActivityPage<ProtocolDto & { compatibleMacroCount: number }>>> {
    return activityPage(this.resourceMetrics, "protocol", sort, (activeSort, totals) =>
      this.protocolRepository.findPage(
        page,
        pageSize,
        search,
        scope,
        userId,
        undefined,
        activeSort,
        filter,
        totals,
      ),
    );
  }
}
