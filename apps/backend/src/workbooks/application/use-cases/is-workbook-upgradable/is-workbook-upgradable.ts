import { Injectable, Logger } from "@nestjs/common";

import { Result, success } from "../../../../common/utils/fp-utils";
import { sameWorkbookDesign } from "../../../core/models/workbook-version.model";
import { WorkbookDto } from "../../../core/models/workbook.model";
import { WorkbookVersionRepository } from "../../../core/repositories/workbook-version.repository";

@Injectable()
export class IsWorkbookUpgradableUseCase {
  private readonly logger = new Logger(IsWorkbookUpgradableUseCase.name);

  constructor(private readonly workbookVersionRepository: WorkbookVersionRepository) {}

  async execute(workbook: WorkbookDto): Promise<Result<boolean>> {
    this.logger.log({
      msg: "Checking workbook upgradable",
      operation: "isWorkbookUpgradable",
      workbookId: workbook.id,
    });

    const latestResult = await this.workbookVersionRepository.getLatestVersion(workbook.id);
    if (latestResult.isFailure()) return latestResult;
    const latest = latestResult.value;
    if (!latest) return success(false);

    if (!sameWorkbookDesign(workbook, latest)) return success(true);

    const matches = await this.workbookVersionRepository.matchesLiveSources(latest);
    if (matches.isFailure()) return matches;
    return success(!matches.value);
  }
}
