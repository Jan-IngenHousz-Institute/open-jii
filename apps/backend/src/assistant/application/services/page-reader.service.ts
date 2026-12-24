import { HttpException, Injectable } from "@nestjs/common";
import { z } from "zod";

import type { AssistantPage, AssistantSource } from "@repo/api/domains/assistant/assistant.schema";
import { zFetchToolOutput } from "@repo/api/domains/search/fetch.tools.schema";

import { AssistantAccessEnded } from "../../../common/modules/mcp/services/auth/session-authority";
import type { AssistantCaller } from "../../../common/modules/mcp/services/auth/session-authority";
import { AssistantOperations } from "../../../common/modules/mcp/services/dispatch/assistant-operations";
import { AppError, failure, success, tryCatch } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import { ExperimentDashboardRepository } from "../../../experiments/core/repositories/experiment-dashboard.repository";
import { itemSource } from "../../core/item-sources";

const SUMMARY_MAX_LENGTH = 1000;

// One UTF-16 unit of a text in JSON, so a repeat of it cuts no escape in half.
const UNIT = String.raw`(?:[^"\\]|\\u[\da-f]{4}|\\[^u])`;
/**
 * The start of the item's own description. An item's content starts with its name and then this,
 * and what follows can hold other descriptions.
 */
const OWN_DESCRIPTION = new RegExp(
  `^{"name":"${UNIT}*","description":"(${UNIT}{0,${SUMMARY_MAX_LENGTH + 1}})`,
);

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
    private readonly dashboards: ExperimentDashboardRepository,
  ) {}

  /** The same refusal for a private, a deleted and an invented page. */
  async read(caller: AssistantCaller, page: AssistantPage): Promise<Result<OpenedPage>> {
    const opened = await tryCatch(async () => {
      try {
        return await (page.type === "dashboard"
          ? this.readDashboard(caller, page.id)
          : this.readItem(caller, page));
      } catch (error) {
        if (error instanceof AssistantAccessEnded) throw accessEnded(error);
        if (error instanceof HttpException && error.getStatus() < 500) return null;
        throw error;
      }
    });
    if (opened.isFailure()) return opened;
    return opened.value ? success(opened.value) : failure(unavailable());
  }

  private async readItem(caller: AssistantCaller, page: AssistantPage): Promise<OpenedPage> {
    const { signal } = new AbortController();
    const { type, title, url, content } = zFetchToolOutput.parse(
      await this.operations.use(caller, "fetch", page, signal),
    );
    const description = OWN_DESCRIPTION.exec(content)?.[1];
    return {
      source: { kind: "item", itemType: type, title, path: new URL(url).pathname },
      summary: summaryOf(description ? z.string().parse(JSON.parse(`"${description}"`)) : null),
    };
  }

  private async readDashboard(caller: AssistantCaller, id: string): Promise<OpenedPage | null> {
    // Only for the id of its experiment. The researcher may not see this one.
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
