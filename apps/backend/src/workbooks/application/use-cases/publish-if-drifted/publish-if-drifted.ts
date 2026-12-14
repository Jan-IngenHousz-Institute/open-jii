import { Injectable } from "@nestjs/common";

import type { Result } from "../../../../common/utils/fp-utils";
import type { WorkbookVersionDto } from "../../../core/models/workbook-version.model";
import { PublishVersionUseCase } from "../publish-version/publish-version";

/**
 * The version that matches the workbook's draft: the latest one when nothing has
 * drifted since it, otherwise a new one. Reusing it is what keeps a repeated attach,
 * upgrade or publish from creating a duplicate version and telling every experiment
 * about it again.
 */
@Injectable()
export class PublishIfDriftedUseCase {
  constructor(private readonly publishVersionUseCase: PublishVersionUseCase) {}

  async execute(
    workbookId: string,
    userId: string,
    options?: { forExperimentId?: string; expectedRevision?: string },
  ): Promise<Result<WorkbookVersionDto>> {
    return this.publishVersionUseCase.execute(workbookId, userId, {
      ...options,
      reuseLatest: true,
    });
  }
}
