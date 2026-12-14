import { ProtocolError, ProtocolErrorCode } from "@modelcontextprotocol/server";
import type { ResourceLink } from "@modelcontextprotocol/server";
import { AgentFunction } from "@nestjs/ai";
import { HttpException, Injectable } from "@nestjs/common";
import { ResourceTemplate, Tool } from "@nestjs/mcp";
import type { McpContext, ResourceTemplateOptions } from "@nestjs/mcp";
import type { z } from "zod";

import {
  fetchItemUri,
  zFetchToolInput,
  zFetchToolOutput,
} from "@repo/api/domains/search/fetch.tools.schema";
import type { FetchItemType } from "@repo/api/domains/search/fetch.tools.schema";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import type { ReadContext } from "../../mcp/mcp-caller";
import { McpCaller, throwMcpFailure } from "../../mcp/mcp-caller";
import { FetchItemUseCase } from "../application/use-cases/fetch-item/fetch-item";
import type { FetchItemInput } from "../application/use-cases/fetch-item/fetch-item";

export const FETCH_CACHE_TTL_MS = 60_000;

const addressOptions = (type: FetchItemType): ResourceTemplateOptions => ({
  name: type,
  uriTemplate: `openjii://${type}/{id}`,
  title: `openJII ${type}`,
  description: `An openJII ${type} you can open, as the fetch tool returns it.`,
  mimeType: "application/json",
  scopes: TOOL_REGISTRY.fetch.scopes,
  cacheHint: { ttlMs: FETCH_CACHE_TTL_MS, cacheScope: "private" },
});

type AddressVariables = Record<string, string | string[]>;

export function resourceLink({
  type,
  id,
  title,
}: {
  type: FetchItemType;
  id: string;
  title: string;
}): ResourceLink {
  return {
    type: "resource_link",
    uri: fetchItemUri(type, id),
    name: title,
    mimeType: "application/json",
  };
}

@Injectable()
export class FetchTools {
  constructor(
    private readonly caller: McpCaller,
    private readonly fetchItem: FetchItemUseCase,
  ) {}

  @AgentFunction({
    name: TOOL_REGISTRY.fetch.name,
    description: TOOL_REGISTRY.fetch.description,
    inputSchema: zFetchToolInput,
  })
  @Tool({
    ...TOOL_REGISTRY.fetch,
    inputSchema: zFetchToolInput,
    outputSchema: zFetchToolOutput,
  })
  async fetch(input: z.infer<typeof zFetchToolInput>, context: ReadContext) {
    const answer = await this.read(context, input);
    if ("toolCallId" in context) return answer;
    return {
      content: [{ type: "text" as const, text: JSON.stringify(answer) }, resourceLink(answer)],
      structuredContent: answer,
    };
  }

  @ResourceTemplate(addressOptions("experiment"))
  experimentAddress({ id }: AddressVariables, context: McpContext) {
    return this.read(context, { id, type: "experiment" });
  }

  @ResourceTemplate(addressOptions("protocol"))
  protocolAddress({ id }: AddressVariables, context: McpContext) {
    return this.read(context, { id, type: "protocol" });
  }

  @ResourceTemplate(addressOptions("macro"))
  macroAddress({ id }: AddressVariables, context: McpContext) {
    return this.read(context, { id, type: "macro" });
  }

  @ResourceTemplate(addressOptions("workbook"))
  workbookAddress({ id }: AddressVariables, context: McpContext) {
    return this.read(context, { id, type: "workbook" });
  }

  private async read(context: ReadContext, input: FetchItemInput) {
    try {
      const user = await this.caller.resolve(context);
      const result = await this.fetchItem.execute(user.id, input);
      if (result.isFailure()) throwMcpFailure(result);
      return result.value;
    } catch (error) {
      if (
        "kind" in context &&
        context.kind === "resource" &&
        context.uri &&
        error instanceof HttpException
      ) {
        const status = error.getStatus();
        if (status === 401 || status === 403) {
          // MCP has no "not allowed" code. Invalid params keeps a refusal out of server errors.
          throw new ProtocolError(ProtocolErrorCode.InvalidParams, error.message, {
            uri: context.uri.href,
            status,
          });
        }
      }
      throw error;
    }
  }
}
