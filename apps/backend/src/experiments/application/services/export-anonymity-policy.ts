import { Injectable } from "@nestjs/common";

import { AuthorizationService } from "../../../authorization/authorization.service";
import type { ExperimentDto } from "../../core/models/experiment.model";

@Injectable()
export class ExportAnonymityPolicy {
  constructor(private readonly authorizationService: AuthorizationService) {}

  async mayHaveNamedExports(experiment: ExperimentDto, userId: string): Promise<boolean> {
    if (!experiment.anonymizeContributors) return true;

    const decision = await this.authorizationService.can(userId, {
      resourceType: "experiment",
      resourceId: experiment.id,
      action: "manage",
    });
    return decision.allow;
  }
}
