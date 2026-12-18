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

import { McpCaller } from "../../authorization/mcp-caller";
import { ReadAgentExperimentDataUseCase } from "../application/use-cases/experiment-data/read-agent-experiment-data";
import { measurementResult } from "./measurement-result";

type CallerContext = Pick<McpContext, "authInfo" | "signal" | "requestInfo">;

// A disconnect during 2025 server setup may only abort the HTTP request.
function callerSignal({ signal, requestInfo }: CallerContext) {
  return requestInfo ? AbortSignal.any([signal, requestInfo.signal]) : signal;
}

@Injectable()
export class ExperimentDataTools {
  constructor(
    private readonly caller: McpCaller,
    private readonly data: ReadAgentExperimentDataUseCase,
  ) {}

  @Tool({
    ...TOOL_REGISTRY.list_experiment_tables,
    inputSchema: zListExperimentTablesToolInput,
    outputSchema: zListExperimentTablesToolOutput,
  })
  async listExperimentTables(
    { id }: z.infer<typeof zListExperimentTablesToolInput>,
    context: CallerContext,
  ) {
    return measurementResult(
      await this.data.listTables(id, () => this.caller.resolve(context), callerSignal(context)),
    );
  }

  @Tool({
    ...TOOL_REGISTRY.read_experiment_rows,
    inputSchema: zReadExperimentRowsToolInput,
    outputSchema: zReadExperimentRowsToolOutput,
  })
  async readExperimentRows(
    input: z.infer<typeof zReadExperimentRowsToolInput>,
    context: CallerContext,
  ) {
    return measurementResult(
      await this.data.readRows(input, () => this.caller.resolve(context), callerSignal(context)),
    );
  }
}
