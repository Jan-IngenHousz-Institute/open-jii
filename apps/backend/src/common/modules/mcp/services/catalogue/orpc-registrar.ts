import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  HttpException,
} from "@nestjs/common";
import type { McpContext, McpServing } from "@nestjs/mcp";
import { COMMON_ERROR_STATUSES, ORPCError } from "@orpc/client";
import { McpRegistrar, mcp } from "@orpc/mcp";
import { os } from "@orpc/server";
import { z } from "zod";

import { MCP_SCOPES, TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import { OperationGuidance, readRecovery } from "../dispatch/operation-guidance";
import type { OperationTools } from "../dispatch/operation-tools";
import { operationToolName } from "./operation-name";
import { portableInput } from "./portable-input";

const args = z.record(z.string(), z.unknown());
interface Context {
  serving: McpServing;
  server: ServerContext;
}
function canRead(serving: McpServing) {
  return serving.transport === "http" && serving.authInfo?.scopes.includes(MCP_SCOPES.read);
}

// One router and registrar for the application's controller-bound reads. Only
// register() closes over an HTTP request, and only the existing Nest server serves it.
export function createOperationRegistrar(
  tools: Pick<OperationTools, "call" | "catalogue">,
  onError?: (error: unknown, tool: string, request: unknown) => void,
) {
  const seen = new Set(Object.keys(TOOL_REGISTRY));
  const router = Object.fromEntries(
    tools.catalogue.map(({ name, description, inputSchema, outputSchema }) => {
      const wire = operationToolName(name);
      if (seen.has(wire)) throw new Error("Duplicate MCP tool: " + wire);
      seen.add(wire);
      const output = z.fromJSONSchema(outputSchema);
      const { $schema: _schema, $defs, ...body } = outputSchema;
      const wrapped = z.strictObject({ result: z.unknown().meta(body) });
      // Describe the same input that OperationTools validates, without converting
      // filters or applying defaults a second time in the protocol layer.
      const procedure = os
        .$context<Context>()
        .meta(mcp.tool({ name: wire, description, annotations: { readOnlyHint: true } }))
        .input(z.unknown().meta(portableInput(inputSchema, name)))
        .output($defs ? wrapped.meta({ $defs }) : wrapped)
        .handler(async ({ input, context: { serving, server } }) => {
          try {
            if (!canRead(serving)) throw new ForbiddenException();
            const parsed = args.safeParse(input);
            if (!parsed.success) throw new BadRequestException();
            const context: McpContext = {
              ...serving,
              kind: "tool",
              name: wire,
              server,
              signal: server.mcpReq.signal,
              requestInfo: server.http?.req ?? serving.requestInfo,
              reportProgress: () => Promise.resolve(),
            };
            const { result } = await tools.call({ name, input: parsed.data }, context);
            if (!output.safeParse(result).success) throw new BadGatewayException();
            return { result };
          } catch (error) {
            onError?.(error, wire, serving.request);
            const status = error instanceof HttpException ? error.getStatus() : 500;
            const code = Object.entries(COMMON_ERROR_STATUSES).find(
              ([, value]) => value === status,
            )?.[0];
            throw new ORPCError(code ?? "INTERNAL_SERVER_ERROR", {
              message: error instanceof OperationGuidance ? error.message : readRecovery(status),
            });
          }
        });
      return [wire, procedure];
    }),
  );
  const registrar = new McpRegistrar(router);
  return {
    async register(server: McpServer, serving: McpServing): Promise<void> {
      if (!canRead(serving)) return;
      await registrar.register(server, { context: (ctx) => ({ server: ctx, serving }) });
    },
  };
}
