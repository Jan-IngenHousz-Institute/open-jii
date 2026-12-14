import { AgentFunction } from "@nestjs/ai";
import { Inject, Injectable, InternalServerErrorException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Tool } from "@nestjs/mcp";
import type { z } from "zod";

import { FEATURE_FLAGS } from "@repo/analytics";
import { zFetchItemType } from "@repo/api/domains/search/fetch.tools.schema";
import { searchResultPath } from "@repo/api/domains/search/search-result-path";
import { zSearchToolInput, zSearchToolOutput } from "@repo/api/domains/search/search.tools.schema";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import type { ReadContext } from "../../mcp/mcp-caller";
import { McpCaller, throwMcpFailure } from "../../mcp/mcp-caller";
import { GlobalSearchUseCase } from "../application/use-cases/global-search/global-search";
import { ANALYTICS_PORT } from "../core/ports/analytics.port";
import type { AnalyticsPort } from "../core/ports/analytics.port";
import { resourceLink } from "./fetch.tools";

@Injectable()
export class SearchTools {
  constructor(
    private readonly caller: McpCaller,
    @Inject(ANALYTICS_PORT)
    private readonly analytics: AnalyticsPort,
    private readonly globalSearch: GlobalSearchUseCase,
    private readonly config: ConfigService,
  ) {}

  @AgentFunction({
    name: TOOL_REGISTRY.search.name,
    description: TOOL_REGISTRY.search.description,
    inputSchema: zSearchToolInput,
  })
  @Tool({
    ...TOOL_REGISTRY.search,
    inputSchema: zSearchToolInput,
    outputSchema: zSearchToolOutput,
  })
  async search(input: z.infer<typeof zSearchToolInput>, context: ReadContext) {
    const user = await this.caller.resolve(context);
    const includeCalibrations = await this.analytics.isFeatureFlagEnabled(
      FEATURE_FLAGS.CALIBRATION,
      user,
    );
    const result = await this.globalSearch.execute(
      user.id,
      input.query,
      input.limit,
      includeCalibrations,
      { types: input.types, excludeTypes: input.excludeTypes, sort: input.sort },
    );
    if (result.isFailure()) throwMcpFailure(result);

    const baseUrl = this.config.getOrThrow<string>("email.baseUrl");
    const answer = zSearchToolOutput.parse({
      results: result.value.results.map((entry) => {
        const path = searchResultPath(entry);
        if (!path) throw new InternalServerErrorException("Search returned an item without a page");
        return { ...entry, url: new URL(path, baseUrl).href };
      }),
    });
    if ("toolCallId" in context) return answer;
    const links = answer.results.flatMap(({ type, id, title }) => {
      const fetchable = zFetchItemType.safeParse(type);
      return fetchable.success ? [resourceLink({ type: fetchable.data, id, title })] : [];
    });
    return {
      content: [{ type: "text" as const, text: JSON.stringify(answer) }, ...links],
      structuredContent: answer,
    };
  }
}
