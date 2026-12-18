import { HttpException, Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import type { McpContext } from "@nestjs/mcp";
import { STATUS_CODES } from "node:http";
import { z } from "zod";

import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import { McpIdentity } from "../auth/mcp-tokens";
import { McpCalls } from "../calls/mcp-calls";
import { OperationCatalogue } from "../catalogue/operation-catalogue";
import {
  NativeReadRefusal,
  ReportedOperationFailure,
  OperationCancelledException,
} from "./internal-operation-dispatch";
import { OperationGuidance, readRecovery } from "./operation-guidance";

const findInput = z.strictObject({
  query: z.string().trim().min(1).max(200).describe("Words to search for, or an exact read name"),
});
const findOutput = z.object({
  operations: z.array(
    z.object({
      name: z.string(),
      description: z.string(),
      inputSchema: z.record(z.string(), z.unknown()),
      outputSchema: z.record(z.string(), z.unknown()).optional(),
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
    private readonly caller: McpIdentity,
    private readonly operations: OperationCatalogue,
    private readonly calls: McpCalls,
  ) {}
  get catalogue() {
    return this.operations.reads;
  }

  @Tool({ ...TOOL_REGISTRY.find_operation, inputSchema: findInput, outputSchema: findOutput })
  async find({ query }: z.infer<typeof findInput>, context: McpContext) {
    await this.caller.resolve(context);
    return { operations: this.operations.find(query) };
  }

  @Tool({ ...TOOL_REGISTRY.call_operation, inputSchema: callInput, outputSchema: callOutput })
  async call({ name, input }: z.infer<typeof callInput>, context: McpContext) {
    // A disconnect during 2025 server setup can abort only the HTTP request.
    const signal = context.requestInfo
      ? AbortSignal.any([context.signal, context.requestInfo.signal])
      : context.signal;
    const checkCancellation = () => {
      if (signal.aborted) throw new OperationCancelledException();
    };
    checkCancellation();
    const principal = await this.caller.resolve(context);
    checkCancellation();
    const operation = this.operations.read(name);
    this.calls.nameOperation(operation.name);
    const result = await this.operations
      .send(operation, input, principal, {
        requestId: requestIdOf(context.request),
        signal,
        operation: operation.name,
        agent: context.authInfo,
      })
      .catch(readFailure);
    return { result };
  }
}

function requestIdOf(request: unknown): string | undefined {
  const id: unknown =
    typeof request === "object" && request !== null && "id" in request ? request.id : undefined;
  return typeof id === "string" || typeof id === "number" ? String(id) : undefined;
}

// Nest sends HttpException messages verbatim for call_operation. Preserve the
// legacy route's own refusals and only locally authored recovery instructions.
function readFailure(error: unknown): never {
  if (
    !(error instanceof HttpException) ||
    error instanceof OperationGuidance ||
    error instanceof NativeReadRefusal ||
    error instanceof OperationCancelledException
  )
    throw error;
  if (error instanceof ReportedOperationFailure) throw new ReportedOperationFailure();
  const status = error.getStatus();
  throw new HttpException(readRecovery(status) ?? STATUS_CODES[status] ?? "Read failed", status);
}
