import { HttpService } from "@nestjs/axios";
import { Injectable } from "@nestjs/common";
import { isAxiosError } from "axios";

import { answerLimits } from "../../../common/utils/answer-limits";
import { getAxiosErrorMessage } from "../../../common/utils/axios-error";
import { AppError, tryCatch } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import type { LibrarySection } from "../../core/models/library.model";
import { fullTextUrl, parseArticle } from "../../core/papers/article";
import type { ApprovedPaper } from "../../core/papers/paper-list.schema";

const TIMEOUT_MS = 30_000;

@Injectable()
export class PaperSourceService {
  constructor(private readonly httpService: HttpService) {}

  async readSections(paper: ApprovedPaper): Promise<Result<LibrarySection[]>> {
    return tryCatch(
      async () => {
        const response = await this.httpService.axiosRef.get<string>(fullTextUrl(paper.pmcid), {
          ...answerLimits(TIMEOUT_MS),
          responseType: "text",
        });
        return parseArticle(response.data).sections;
      },
      // A parser's own message can quote the article, so it is not passed on.
      (error) =>
        AppError.internal(
          isAxiosError(error)
            ? `Europe PMC did not serve the article: ${getAxiosErrorMessage(error)}`
            : "Europe PMC's answer is not a readable article",
        ),
    );
  }
}
