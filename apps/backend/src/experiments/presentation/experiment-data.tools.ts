import { AgentFunction } from "@nestjs/ai";
import { Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import type { McpContext } from "@nestjs/mcp";
import type { z } from "zod";

import {
  zListExperimentTablesToolInput,
  zListExperimentTablesToolOutput,
  zReadExperimentRowsToolInput,
  zReadExperimentRowsToolOutput,
} from "@repo/api/domains/experiment/data/experiment-data.tools.schema";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import type { ReadContext } from "../../mcp/mcp-caller";
import { McpCaller, throwMcpFailure } from "../../mcp/mcp-caller";
import { ReadAgentExperimentDataUseCase } from "../application/use-cases/experiment-data/read-agent-experiment-data";

type CallerContext = ReadContext | Pick<McpContext, "authInfo" | "signal" | "requestInfo">;

// A disconnect during 2025 server setup may only abort the HTTP request.
function callerSignal(context: CallerContext) {
  const { signal } = context;
  const requestInfo = "requestInfo" in context ? context.requestInfo : undefined;
  return requestInfo ? AbortSignal.any([signal, requestInfo.signal]) : signal;
}

@Injectable()
export class ExperimentDataTools {
  constructor(
    private readonly caller: McpCaller,
    private readonly data: ReadAgentExperimentDataUseCase,
  ) {}

  @AgentFunction({
    name: TOOL_REGISTRY.list_experiment_tables.name,
    description: TOOL_REGISTRY.list_experiment_tables.description,
    inputSchema: zListExperimentTablesToolInput,
  })
  @Tool({
    ...TOOL_REGISTRY.list_experiment_tables,
    inputSchema: zListExperimentTablesToolInput,
    outputSchema: zListExperimentTablesToolOutput,
  })
  async listExperimentTables(
    { id }: z.infer<typeof zListExperimentTablesToolInput>,
    context: CallerContext,
  ) {
    const result = await this.data.listTables(
      id,
      () => this.caller.resolve(context),
      callerSignal(context),
    );
    if (result.isFailure()) throwMcpFailure(result);
    return result.value;
  }

  @AgentFunction({
    name: TOOL_REGISTRY.read_experiment_rows.name,
    description: TOOL_REGISTRY.read_experiment_rows.description,
    inputSchema: zReadExperimentRowsToolInput,
  })
  @Tool({
    ...TOOL_REGISTRY.read_experiment_rows,
    inputSchema: zReadExperimentRowsToolInput,
    outputSchema: zReadExperimentRowsToolOutput,
  })
  async readExperimentRows(
    input: z.infer<typeof zReadExperimentRowsToolInput>,
    context: CallerContext,
  ) {
    const result = await this.data.readRows(
      input,
      () => this.caller.resolve(context),
      callerSignal(context),
    );
    if (result.isFailure()) throwMcpFailure(result);
    return result.value;
  }
}
