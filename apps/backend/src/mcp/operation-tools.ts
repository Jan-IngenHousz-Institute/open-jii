import { Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import type { McpContext } from "@nestjs/mcp";
import { z } from "zod";

import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import { InternalOperationDispatch } from "./internal-operation-dispatch";
import { McpCaller } from "./mcp-caller";
import { findOperations, operationPath } from "./operation-catalogue";

const findInput = z.strictObject({ query: z.string().trim().min(1).max(200) });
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
  name: z.string().min(1).max(100),
  input: z.record(z.string(), z.unknown()),
});
const callOutput = z.object({ result: z.record(z.string(), z.unknown()) });

@Injectable()
export class OperationTools {
  constructor(
    private readonly caller: McpCaller,
    private readonly dispatch: InternalOperationDispatch,
  ) {}

  @Tool({ ...TOOL_REGISTRY.find_operation, inputSchema: findInput, outputSchema: findOutput })
  async find({ query }: z.infer<typeof findInput>, context: McpContext) {
    await this.caller.resolve(context);
    return { operations: findOperations(query) };
  }

  @Tool({ ...TOOL_REGISTRY.call_operation, inputSchema: callInput, outputSchema: callOutput })
  async call({ name, input }: z.infer<typeof callInput>, context: McpContext) {
    const user = await this.caller.resolve(context);
    const result = await this.dispatch.get(operationPath(name, input), user);
    return callOutput.parse({ result });
  }
}
