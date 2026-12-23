import { Injectable } from "@nestjs/common";

import { AuthorizationService } from "../../../authorization/authorization.service";
import type { ExperimentDto } from "../../core/models/experiment.model";

/**
 * Decides whether a caller's exports of an experiment must be anonymized. When the experiment
 * anonymizes contributors, only someone who may manage it can see or create exports that name
 * them; every other reader is held to the setting.
 */
@Injectable()
export class ExportAnonymityPolicy {
  constructor(private readonly authz: AuthorizationService) {}

  async isRequiredFor(
    experiment: Pick<ExperimentDto, "id" | "anonymizeContributors">,
    userId: string,
  ): Promise<boolean> {
    if (!experiment.anonymizeContributors) return false;

    const decision = await this.authz.can(userId, {
      resourceType: "experiment",
      resourceId: experiment.id,
      action: "manage",
    });
    return !decision.allow;
  }
}
