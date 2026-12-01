import { Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import type { McpContext } from "@nestjs/mcp";
import { z } from "zod";

import { zGlobalSearchResponse } from "@repo/api/domains/search/search.schema";

import { mcpUserId, throwMcpFailure } from "../../mcp/mcp-caller";
import { GlobalSearchUseCase } from "../application/use-cases/global-search/global-search";

// The contract coerces `limit` from a query string; a tool argument is already a number.
const zSearchInput = z.object({
  query: z.string().trim().min(1).max(200).describe("Words to look for"),
  limit: z.number().int().min(1).max(32).optional().describe("Results to return, 20 by default"),
});

@Injectable()
export class SearchTools {
  constructor(private readonly globalSearchUseCase: GlobalSearchUseCase) {}

  @Tool({
    name: "search",
    title: "Search openJII",
    description:
      "Searches everything the researcher can open: experiments, protocols, macros, workbooks, " +
      "organisations, devices, dashboards and visualizations, ranked by relevance. Each result " +
      "carries a type and an id to read it with.",
    inputSchema: zSearchInput,
    outputSchema: zGlobalSearchResponse,
    annotations: { readOnlyHint: true, openWorldHint: false },
  })
  async search(input: z.infer<typeof zSearchInput>, context: McpContext) {
    const result = await this.globalSearchUseCase.execute(
      mcpUserId(context),
      input.query,
      input.limit ?? 20,
      false,
    );
    if (result.isFailure()) return throwMcpFailure(result);
    return result.value;
  }
}
