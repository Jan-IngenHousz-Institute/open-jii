import { ProtocolError, ProtocolErrorCode } from "@modelcontextprotocol/server";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ResourceTemplate, Tool } from "@nestjs/mcp";
import type { McpContext } from "@nestjs/mcp";
import { createHash } from "node:crypto";
import { z } from "zod";

import { experimentPath } from "@repo/api/domains/experiment/experiment-path";
import {
  FETCH_MAX_CHARACTERS,
  fetchItemUri,
  zFetchItemType,
  zFetchToolInput,
  zFetchToolOutput,
} from "@repo/api/domains/search/fetch.tools.schema";
import type { FetchItemType, FetchToolOutput } from "@repo/api/domains/search/fetch.tools.schema";
import { searchResultPath } from "@repo/api/domains/search/search-result-path";
import { zWorkbookCellArray } from "@repo/api/domains/workbook/workbook-cells.schema";
import { bytesToText } from "@repo/api/transforms/base64-text";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import { AuthorizationService } from "../../authorization/authorization.service";
import { CanAccessGuard } from "../../authorization/can-access.guard";
import { GetExperimentAccessUseCase } from "../../experiments/application/use-cases/get-experiment-access/get-experiment-access";
import { GetMacroUseCase } from "../../macros/application/use-cases/get-macro/get-macro";
import { McpCaller, throwMcpFailure } from "../../mcp/mcp-caller";
import { GetProtocolUseCase } from "../../protocols/application/use-cases/get-protocol/get-protocol";
import { parseProtocolCode } from "../../protocols/presentation/protocol.controller";
import { GetWorkbookUseCase } from "../../workbooks/application/use-cases/get-workbook/get-workbook";

export const FETCH_CACHE_TTL_MS = 60_000;

const addressOptions = (type: FetchItemType) => ({
  name: type,
  uriTemplate: `openjii://${type}/{id}`,
  title: `openJII ${type}`,
  description: `An openJII ${type} you can open, as the fetch tool returns it.`,
  mimeType: "application/json",
  scopes: TOOL_REGISTRY.fetch.scopes,
  cacheHint: { ttlMs: FETCH_CACHE_TTL_MS, cacheScope: "private" as const },
});

type AddressVariables = Record<string, string | string[]>;

interface Part {
  offset: number;
  revision?: string;
}

interface Item {
  title: string;
  path: string;
  content: Record<string, unknown>;
}

const owner = (item: { organizationId: string | null; organizationName?: string | null }) => ({
  id: item.organizationId,
  name: item.organizationName ?? null,
});

export function resourceLink({
  type,
  id,
  title,
}: {
  type: FetchItemType;
  id: string;
  title: string;
}) {
  return {
    type: "resource_link" as const,
    uri: fetchItemUri(type, id),
    name: title,
    mimeType: "application/json",
  };
}

@Injectable()
export class FetchTools {
  private readonly logger = new Logger(FetchTools.name);

  constructor(
    private readonly caller: McpCaller,
    private readonly access: CanAccessGuard,
    private readonly authz: AuthorizationService,
    private readonly getExperiment: GetExperimentAccessUseCase,
    private readonly getProtocol: GetProtocolUseCase,
    private readonly getMacro: GetMacroUseCase,
    private readonly getWorkbook: GetWorkbookUseCase,
    private readonly config: ConfigService,
  ) {}

  @Tool({
    ...TOOL_REGISTRY.fetch,
    inputSchema: zFetchToolInput,
    outputSchema: zFetchToolOutput,
  })
  async fetch(input: z.infer<typeof zFetchToolInput>, context: McpContext) {
    const answer = await this.read(context, input.id, input.type, input);
    return {
      content: [{ type: "text" as const, text: JSON.stringify(answer) }, resourceLink(answer)],
      structuredContent: answer,
    };
  }

  @ResourceTemplate(addressOptions("experiment"))
  experimentAddress({ id }: AddressVariables, context: McpContext) {
    return this.read(context, id, "experiment");
  }

  @ResourceTemplate(addressOptions("protocol"))
  protocolAddress({ id }: AddressVariables, context: McpContext) {
    return this.read(context, id, "protocol");
  }

  @ResourceTemplate(addressOptions("macro"))
  macroAddress({ id }: AddressVariables, context: McpContext) {
    return this.read(context, id, "macro");
  }

  @ResourceTemplate(addressOptions("workbook"))
  workbookAddress({ id }: AddressVariables, context: McpContext) {
    return this.read(context, id, "workbook");
  }

  private async read(
    context: McpContext,
    id: unknown,
    type: FetchItemType | undefined,
    part: Part = { offset: 0 },
  ): Promise<FetchToolOutput> {
    try {
      return await this.answer(context, id, type, part);
    } catch (error) {
      const status = error instanceof HttpException ? error.getStatus() : undefined;
      if (context.kind === "resource" && context.uri && (status === 401 || status === 403)) {
        // MCP defines no "not allowed" code; invalid params is the nearest, and not a server fault.
        throw new ProtocolError(ProtocolErrorCode.InvalidParams, (error as Error).message, {
          uri: context.uri.href,
          status,
        });
      }
      throw error;
    }
  }

  private async answer(
    context: McpContext,
    id: unknown,
    type: FetchItemType | undefined,
    { offset, revision: expected }: Part,
  ): Promise<FetchToolOutput> {
    const user = await this.caller.resolve(context);
    const kind = type ?? (await this.findType(id, user.id));
    await this.access.decide(user.id, { resource: kind, action: "read" }, id);
    const itemId = z.guid().parse(id);
    const item = await this.load(kind, itemId, user.id);
    const document = JSON.stringify(item.content);
    const revision = createHash("sha256").update(document).digest("hex").slice(0, 16);

    if (offset > 0) {
      if (!expected) {
        throw new BadRequestException(
          "revision is required when offset is above 0: pass the revision the earlier parts returned",
        );
      }
      if (expected !== revision) {
        throw new ConflictException(
          "This item changed after the earlier parts were read: read it again from offset 0",
        );
      }
      if (offset >= document.length) {
        throw new BadRequestException(
          `offset must be below ${document.length}, the length of this item's content`,
        );
      }
      if (/[\uDC00-\uDFFF]/.test(document[offset])) {
        throw new BadRequestException(
          `offset ${offset} falls inside a character: offsets count UTF-16 code units, so pass the nextOffset the previous part returned`,
        );
      }
    }
    let end = Math.min(offset + FETCH_MAX_CHARACTERS, document.length);
    // Keep a surrogate pair in one part, so each part is valid text on its own.
    if (end < document.length && /[\uD800-\uDBFF]/.test(document[end - 1])) end -= 1;

    return zFetchToolOutput.parse({
      type: kind,
      id: itemId,
      title: item.title,
      url: new URL(item.path, this.config.getOrThrow<string>("email.baseUrl")).href,
      uri: fetchItemUri(kind, itemId),
      content: document.slice(offset, end),
      offset,
      length: document.length,
      nextOffset: end < document.length ? end : null,
      revision,
    });
  }

  private async findType(id: unknown, userId: string): Promise<FetchItemType> {
    const parsed = z.guid().safeParse(id);
    if (!parsed.success) throw new BadRequestException("Invalid id");
    const types = zFetchItemType.options;
    const owners = await Promise.all(
      types.map((type) => this.authz.getOwnership(type, parsed.data)),
    );
    const found = types.filter((_, index) => owners[index] !== null);
    if (found.length === 0) {
      throw new NotFoundException(
        `No experiment, protocol, macro or workbook with ID ${parsed.data} was found`,
      );
    }
    if (found.length === 1) return found[0];

    // Name only the kinds the caller may read, so a refusal does not reveal the others.
    const decisions = await Promise.all(
      found.map((type) =>
        this.authz.can(userId, { resourceType: type, resourceId: parsed.data, action: "read" }),
      ),
    );
    const readable = found.filter((_, index) => decisions[index].allow);
    if (readable.length === 0) {
      throw new ForbiddenException(`You cannot read the item with ID ${parsed.data}`);
    }
    if (readable.length > 1) {
      throw new BadRequestException(
        `More than one item has ID ${parsed.data} (${readable.join(", ")}); pass type to say which one to read`,
      );
    }
    return readable[0];
  }

  private async load(type: FetchItemType, id: string, userId: string): Promise<Item> {
    switch (type) {
      case "experiment": {
        const result = await this.getExperiment.execute(id, userId);
        if (result.isFailure()) throwMcpFailure(result);
        const { experiment } = result.value;
        return {
          title: experiment.name,
          path: experimentPath(id, experiment.status === "archived"),
          content: {
            name: experiment.name,
            description: experiment.description,
            status: experiment.status,
            visibility: experiment.visibility,
            owner: owner(experiment),
            workbookId: experiment.workbookId,
            workbookVersionId: experiment.workbookVersionId,
            createdAt: experiment.createdAt,
            updatedAt: experiment.updatedAt,
          },
        };
      }
      case "protocol": {
        const result = await this.getProtocol.execute(id);
        if (result.isFailure()) throwMcpFailure(result);
        const protocol = result.value;
        return {
          title: protocol.name,
          path: this.pagePath(type, id),
          content: {
            name: protocol.name,
            description: protocol.description,
            family: protocol.family,
            visibility: protocol.visibility,
            owner: owner(protocol),
            forkedFrom: protocol.forkedFrom,
            createdAt: protocol.createdAt,
            updatedAt: protocol.updatedAt,
            code: parseProtocolCode(protocol.code, this.logger),
          },
        };
      }
      case "macro": {
        const result = await this.getMacro.execute(id);
        if (result.isFailure()) throwMcpFailure(result);
        const macro = result.value;
        return {
          title: macro.name,
          path: this.pagePath(type, id),
          content: {
            name: macro.name,
            description: macro.description,
            language: macro.language,
            visibility: macro.visibility,
            owner: owner(macro),
            forkedFrom: macro.forkedFrom,
            createdAt: macro.createdAt,
            updatedAt: macro.updatedAt,
            code: bytesToText(Buffer.from(macro.code, "base64")),
          },
        };
      }
      case "workbook": {
        const result = await this.getWorkbook.execute(id, userId);
        if (result.isFailure()) throwMcpFailure(result);
        const workbook = result.value;
        return {
          title: workbook.name,
          path: this.pagePath(type, id),
          content: {
            name: workbook.name,
            description: workbook.description,
            visibility: workbook.visibility,
            owner: owner(workbook),
            forkedFrom: workbook.forkedFrom,
            createdAt: workbook.createdAt,
            updatedAt: workbook.updatedAt,
            metadata: workbook.metadata,
            cells: zWorkbookCellArray.parse(workbook.cells),
          },
        };
      }
    }
  }

  private pagePath(type: Exclude<FetchItemType, "experiment">, id: string) {
    const path = searchResultPath({ type, id, parent: null });
    if (!path) throw new Error(`No page for ${type} ${id}`);
    return path;
  }
}
