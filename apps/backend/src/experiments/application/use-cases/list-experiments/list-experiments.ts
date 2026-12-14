import { Injectable } from "@nestjs/common";

import { ActivityListing } from "../../../../metrics/application/activity-listing";
import { ResourceMetricsService } from "../../../../metrics/application/resource-metrics.service";
import { ExperimentRepository } from "../../../core/repositories/experiment.repository";
import type {
  ExperimentListFilter,
  ExperimentSearchRow,
} from "../../../core/repositories/experiment.repository";

@Injectable()
export class ListExperimentsUseCase extends ActivityListing<
  ExperimentListFilter,
  ExperimentSearchRow
> {
  constructor(repository: ExperimentRepository, metrics: ResourceMetricsService) {
    super("experiment", repository, metrics);
  }
}
