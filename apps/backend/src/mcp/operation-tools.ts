import { AgentFunction } from "@nestjs/ai";
import { Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { z } from "zod";

import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import {
  InternalOperationDispatch,
  OperationCancelledException,
} from "./internal-operation-dispatch";
import type { ReadContext } from "./mcp-caller";
import { McpCaller } from "./mcp-caller";
import { McpCalls } from "./mcp-calls";
import { enrolledOperation, findOperations } from "./operation-catalogue";

const findInput = z.strictObject({
  query: z.string().trim().min(1).max(200).describe("Words to search for, or an exact read name"),
});
const findOutput = z.object({
  operations: z.array(
    z.object({
      name: z.string(),
      description: z.string(),
      inputSchema: z.record(z.string(), z.unknown()),
    }),
  ),
});
const callInput = z.strictObject({
  name: z.string().min(1).max(100).describe("The exact name find_operation returned"),
  input: z
    .record(z.string(), z.unknown())
    .default({})
    .describe("The read's input, fitting the inputSchema find_operation returned"),
});
const callOutput = z.object({ result: z.unknown() });

@Injectable()
export class OperationTools {
  constructor(
    private readonly caller: McpCaller,
    private readonly dispatch: InternalOperationDispatch,
    private readonly calls: McpCalls,
  ) {}

  @AgentFunction({
    name: TOOL_REGISTRY.find_operation.name,
    description: TOOL_REGISTRY.find_operation.description,
    inputSchema: findInput,
  })
  @Tool({ ...TOOL_REGISTRY.find_operation, inputSchema: findInput, outputSchema: findOutput })
  async find({ query }: z.infer<typeof findInput>, context: ReadContext) {
    await this.caller.resolve(context);
    return { operations: findOperations(query) };
  }

  @AgentFunction({
    name: TOOL_REGISTRY.call_operation.name,
    description: TOOL_REGISTRY.call_operation.description,
    inputSchema: callInput,
  })
  @Tool({ ...TOOL_REGISTRY.call_operation, inputSchema: callInput, outputSchema: callOutput })
  async call({ name, input }: z.infer<typeof callInput>, context: ReadContext) {
    // A disconnect during 2025 server setup can abort only the HTTP request.
    const signal =
      "requestInfo" in context && context.requestInfo
        ? AbortSignal.any([context.signal, context.requestInfo.signal])
        : context.signal;
    const checkCancellation = () => {
      if (signal.aborted) throw new OperationCancelledException();
    };
    checkCancellation();
    const principal = await this.caller.resolve(context);
    checkCancellation();
    const operation = enrolledOperation(name);
    this.calls.nameOperation(operation.name);
    const path = await operation.requestPath(input);
    checkCancellation();
    const result = await this.dispatch.get(path, principal, {
      requestId: requestIdOf(context.request),
      signal,
      operation: operation.name,
      agent: "authInfo" in context ? context.authInfo : undefined,
    });
    return { result };
  }
}

function requestIdOf(request: unknown): string | undefined {
  const id: unknown =
    typeof request === "object" && request !== null && "id" in request ? request.id : undefined;
  return typeof id === "string" || typeof id === "number" ? String(id) : undefined;
}
