import { AgentFunction } from "@nestjs/ai";
import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Tool } from "@nestjs/mcp";
import type { z } from "zod";

import { experimentPath } from "@repo/api/domains/experiment/experiment-path";
import {
  zListExperimentsToolInput,
  zListExperimentsToolOutput,
} from "@repo/api/domains/experiment/experiment.tools.schema";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import { toPage } from "../../common/utils/pagination";
import type { ReadContext } from "../../mcp/mcp-caller";
import { McpCaller, throwMcpFailure } from "../../mcp/mcp-caller";
import { ExperimentRepository } from "../core/repositories/experiment.repository";

@Injectable()
export class ExperimentTools {
  constructor(
    private readonly caller: McpCaller,
    private readonly experiments: ExperimentRepository,
    private readonly config: ConfigService,
  ) {}

  @AgentFunction({
    name: TOOL_REGISTRY.list_experiments.name,
    description: TOOL_REGISTRY.list_experiments.description,
    inputSchema: zListExperimentsToolInput,
  })
  @Tool({
    ...TOOL_REGISTRY.list_experiments,
    inputSchema: zListExperimentsToolInput,
    outputSchema: zListExperimentsToolOutput,
  })
  async listExperiments(input: z.infer<typeof zListExperimentsToolInput>, context: ReadContext) {
    const user = await this.caller.resolve(context);
    const { page, pageSize, scope, search } = input;
    const result = await this.experiments.findPage(page, pageSize, {
      userId: user.id,
      scope,
      search,
    });
    if (result.isFailure()) throwMcpFailure(result);

    return zListExperimentsToolOutput.parse(
      toPage(result.value, page, pageSize, (items) =>
        items.map((item) => ({ ...item, url: this.linkToExperiment(item.id) })),
      ),
    );
  }

  private linkToExperiment(id: string) {
    return new URL(experimentPath(id), this.config.getOrThrow<string>("email.baseUrl")).href;
  }
}
