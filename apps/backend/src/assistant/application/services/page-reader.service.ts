import { HttpException, Injectable } from "@nestjs/common";
import { z } from "zod";

import type { AssistantPage, AssistantSource } from "@repo/api/domains/assistant/assistant.schema";
import type { FetchItemType } from "@repo/api/domains/search/fetch.tools.schema";

import { throwMcpFailure } from "../../../authorization/mcp-caller";
import { AssistantAccessEnded } from "../../../common/modules/mcp/services/auth/session-authority";
import type { AssistantCaller } from "../../../common/modules/mcp/services/auth/session-authority";
import { AssistantOperations } from "../../../common/modules/mcp/services/dispatch/assistant-operations";
import { AppError, failure, success, tryCatch } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import { ExperimentDashboardRepository } from "../../../experiments/core/repositories/experiment-dashboard.repository";
import { FetchItemUseCase } from "../../../search/application/use-cases/fetch-item/fetch-item";
import { itemSource } from "../../core/item-sources";

const SUMMARY_MAX_LENGTH = 1000;

const zDashboardRead = z.object({ result: z.looseObject({ description: z.string().nullable() }) });

export interface OpenedPage {
  source: AssistantSource;
  summary: string | null;
}

const unavailable = () =>
  AppError.reason("This page is not available", "ASSISTANT_PAGE_UNAVAILABLE", {}, 404);

/** Opens the page a question is about, as the researcher who asks. */
@Injectable()
export class PageReaderService {
  constructor(
    private readonly operations: AssistantOperations,
    private readonly items: FetchItemUseCase,
    private readonly dashboards: ExperimentDashboardRepository,
  ) {}

  /** The same refusal for a private, a deleted and an invented page. */
  async read(caller: AssistantCaller, page: AssistantPage): Promise<Result<OpenedPage>> {
    const opened = await tryCatch(async () => {
      try {
        const { type, id } = page;
        return await (type === "dashboard"
          ? this.readDashboard(caller, id)
          : this.readItem(caller, { type, id }));
      } catch (error) {
        if (error instanceof AssistantAccessEnded) throw accessEnded(error);
        if (error instanceof HttpException && error.getStatus() < 500) return null;
        throw error;
      }
    });
    if (opened.isFailure()) return opened;
    return opened.value ? success(opened.value) : failure(unavailable());
  }

  private async readItem(
    caller: AssistantCaller,
    { type, id }: AssistantPage & { type: FetchItemType },
  ): Promise<OpenedPage> {
    await this.operations.requireAccess(caller);
    const opened = await this.items.open(caller.userId, { type, id });
    if (opened.isFailure()) throwMcpFailure(opened);
    const { title, path, content } = opened.value;
    return {
      source: { kind: "item", itemType: type, title, path },
      summary: summaryOf(content.description),
    };
  }

  private async readDashboard(caller: AssistantCaller, id: string): Promise<OpenedPage | null> {
    // Only for the id of its experiment, which every dashboard operation asks for and none finds. The
    // researcher may not see this one.
    const found = await this.dashboards.findById(id);
    if (found.isFailure()) throw found.error;
    if (!found.value) return null;

    const call = {
      name: "experiments.getExperimentDashboard",
      input: { id: found.value.experimentId, dashboardId: id },
    };
    const { result } = zDashboardRead.parse(
      await this.operations.call(caller, call, new AbortController().signal),
    );
    const source = itemSource(result, "dashboard");
    return source && { source, summary: summaryOf(result.description) };
  }
}

/** The refusal the researcher gets anywhere else, because it is not about the page. */
function accessEnded(error: AssistantAccessEnded): AppError {
  const { message } = error;
  return error.getStatus() === 401 ? AppError.unauthorized(message) : AppError.forbidden(message);
}

function summaryOf(description: string | null): string | null {
  if (!description) return null;
  return description.length > SUMMARY_MAX_LENGTH
    ? `${description.slice(0, SUMMARY_MAX_LENGTH).toWellFormed()}…`
    : description;
}
