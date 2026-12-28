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

import {
  MCP_SCOPES,
  TOOL_REGISTRY,
  WRITE_OPERATION_ANNOTATIONS,
  API_READ,
} from "@repo/mcp/tool-registry";

import type { ApiGrantService } from "../auth/api-grant";
import {
  ConfirmedWriteFailure,
  UnconfirmedWrite,
  DeclaredRefusal,
  RefusedWrite,
  OperationCancelledException,
  WriteConflict,
} from "../dispatch/internal-operation-dispatch";
import { OperationGuidance, readRecovery } from "../dispatch/operation-guidance";
import type { OperationTools } from "../dispatch/operation-tools";
import type { StreamTool } from "./operation-catalogue";
import { operationToolName } from "./operation-name";
import { portableInput } from "./portable-input";
import type { PublishedOperation } from "./published-api";

const args = z.record(z.string(), z.unknown());
interface Context {
  serving: McpServing;
  server: ServerContext;
}
function canRead(serving: McpServing) {
  return serving.transport === "http" && serving.authInfo?.scopes.includes(MCP_SCOPES.read);
}

type RegistrarTools = Pick<OperationTools, "call"> & {
  grants: Pick<ApiGrantService, "require">;
  catalogue: Readonly<OperationTools["catalogue"]>;
};

export function createOperationRegistrar(
  tools: RegistrarTools,
  onError?: (error: unknown, tool: string, request: unknown) => void,
  apiOperations: readonly PublishedOperation[] = [],
  stream?: StreamTool,
) {
  for (const entries of [tools.catalogue, apiOperations]) {
    const seen = new Set(Object.keys(TOOL_REGISTRY));
    if (stream) seen.add(operationToolName(stream.name));
    for (const { name } of entries) {
      const wire = operationToolName(name);
      if (seen.has(wire)) throw new Error("Duplicate MCP tool: " + wire);
      seen.add(wire);
    }
  }

  function registrarFor(
    operations: readonly (OperationTools["catalogue"][number] | PublishedOperation)[],
  ) {
    const router = Object.fromEntries(
      operations.map((operation) => {
        const { name, description, inputSchema, outputSchema } = operation;
        const mutation = "mutation" in operation && operation.mutation;
        const wire = operationToolName(name);
        const output = "mutation" in operation ? undefined : z.fromJSONSchema(outputSchema);
        // Local references resolve against the document, not the nested result.
        const { $schema: _schema, $defs, ...body } = outputSchema;
        const wrapped = z.strictObject({
          result: z.unknown().meta(body),
          ...("mutation" in operation && {
            status: z.literal(operation.status),
            ...(operation.headers && { headers: operation.headers }),
          }),
        });
        // Describe the same input that OperationTools validates, without converting
        // filters or applying defaults a second time in the protocol layer.
        const procedure = os
          .$context<Context>()
          .meta(
            mcp.tool({
              name: wire,
              description,
              annotations: mutation ? WRITE_OPERATION_ANNOTATIONS : { readOnlyHint: true },
            }),
          )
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
              const result = await tools.call({ name, input: parsed.data }, context);
              if (output && !output.safeParse(result.result).success)
                throw new BadGatewayException();
              return result;
            } catch (error) {
              onError?.(error, wire, serving.request);
              const status = error instanceof HttpException ? error.getStatus() : 500;
              const code = Object.entries(COMMON_ERROR_STATUSES).find(
                ([, value]) => value === status,
              )?.[0];
              if (error instanceof DeclaredRefusal)
                throw new ORPCError(error.code, { message: error.message, data: { status } });
              if (error instanceof WriteConflict)
                throw new ORPCError("CONFLICT", {
                  message: error.message,
                  data: {
                    ...error.result().structuredContent,
                    ...("mutation" in operation && { status }),
                  },
                });
              if (mutation && error instanceof HttpException) {
                if (
                  error instanceof ConfirmedWriteFailure ||
                  (error instanceof UnconfirmedWrite && status >= 500) ||
                  error instanceof OperationCancelledException
                )
                  throw new ORPCError(code ?? "INTERNAL_SERVER_ERROR", { message: error.message });
                if (status >= 500)
                  throw new ORPCError(code ?? "INTERNAL_SERVER_ERROR", {
                    message:
                      "Check Connected apps and read the target before retrying. Do not repeat an uncertain change.",
                  });
              }
              throw new ORPCError(code ?? "INTERNAL_SERVER_ERROR", {
                message:
                  error instanceof OperationGuidance ||
                  error instanceof RefusedWrite ||
                  error instanceof UnconfirmedWrite
                    ? error.message
                    : mutation
                      ? undefined
                      : readRecovery(status),
                ...("mutation" in operation && status < 500 && { data: { status } }),
              });
            }
          });
        return [wire, procedure];
      }),
    );

    return new McpRegistrar(router);
  }
  // Cache contract metadata by consent version only. The caller and grant are per request.
  const published = new Map<boolean, ReturnType<typeof registrarFor>>();
  const reads = registrarFor(tools.catalogue);

  return {
    async register(server: McpServer, serving: McpServing) {
      if (!canRead(serving)) return false;
      const context = (ctx: ServerContext) => ({ server: ctx, serving });
      if (serving.authInfo?.scopes.includes(API_READ)) {
        const grant = await tools.grants
          .require(serving.authInfo, serving.requestInfo?.signal)
          .catch((error: unknown) => {
            if (!(error instanceof ForbiddenException)) throw error;
            return null;
          });
        if (!grant) return false;
        let registrar = published.get(grant.write);
        if (!registrar) {
          registrar = registrarFor(apiOperations.filter((op) => grant.write || !op.mutation));
          published.set(grant.write, registrar);
        }
        await registrar.register(server, { context });
        stream?.register(server, serving, grant);
        return grant.write;
      }
      await reads.register(server, { context });
      return false;
    },
  };
}
