import { Injectable, Logger } from "@nestjs/common";

import type { SearchResult } from "@repo/api/domains/search/search.schema";

import { Result, isFailure, success } from "../../../../common/utils/fp-utils";
import { GlobalSearchRepository } from "../../../core/repositories/global-search.repository";

@Injectable()
export class GlobalSearchUseCase {
  private readonly logger = new Logger(GlobalSearchUseCase.name);

  constructor(private readonly repository: GlobalSearchRepository) {}

  async execute(
    userId: string,
    query: string,
    limit: number,
    includeCalibrations: boolean,
  ): Promise<Result<{ results: SearchResult[] }>> {
    this.logger.log({ msg: "Global search", operation: "globalSearch" });

    const ranked = await this.repository.search(userId, query, limit, includeCalibrations);
    if (isFailure(ranked)) return ranked;

    return success({ results: ranked.value.map(({ score: _score, ...result }) => result) });
  }
}
