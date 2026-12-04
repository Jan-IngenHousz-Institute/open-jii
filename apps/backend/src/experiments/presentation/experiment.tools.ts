import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Tool } from "@nestjs/mcp";
import type { McpContext } from "@nestjs/mcp";
import type { z } from "zod";

import { experimentPath } from "@repo/api/domains/experiment/experiment-path";
import {
  zGetExperimentToolInput,
  zGetExperimentToolOutput,
  zListExperimentsToolInput,
  zListExperimentsToolOutput,
} from "@repo/api/domains/experiment/experiment.tools.schema";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import { CanAccess } from "../../authorization/can-access.decorator";
import { toPage } from "../../common/utils/pagination";
import { McpCaller, throwMcpFailure } from "../../mcp/mcp-caller";
import { GetExperimentAccessUseCase } from "../application/use-cases/get-experiment-access/get-experiment-access";
import { ListExperimentsUseCase } from "../application/use-cases/list-experiments/list-experiments";

@Injectable()
export class ExperimentTools {
  constructor(
    private readonly caller: McpCaller,
    private readonly list: ListExperimentsUseCase,
    private readonly getAccess: GetExperimentAccessUseCase,
    private readonly config: ConfigService,
  ) {}

  @Tool({
    ...TOOL_REGISTRY.list_experiments,
    inputSchema: zListExperimentsToolInput,
    outputSchema: zListExperimentsToolOutput,
  })
  async listExperiments(input: z.infer<typeof zListExperimentsToolInput>, context: McpContext) {
    const user = await this.caller.resolve(context);
    const { page, pageSize, scope, search } = input;
    const result = await this.list.executePaginated(
      user.id,
      page,
      pageSize,
      scope,
      undefined,
      search,
    );
    if (result.isFailure()) throwMcpFailure(result);

    return zListExperimentsToolOutput.parse(
      toPage(result.value, page, pageSize, (items) =>
        items.map((item) => ({ ...item, url: this.linkToExperiment(item.id) })),
      ),
    );
  }

  @CanAccess({ resource: "experiment", action: "read" })
  @Tool({
    ...TOOL_REGISTRY.get_experiment,
    inputSchema: zGetExperimentToolInput,
    outputSchema: zGetExperimentToolOutput,
  })
  async getExperiment(input: z.infer<typeof zGetExperimentToolInput>, context: McpContext) {
    const user = await this.caller.resolve(context);
    const result = await this.getAccess.execute(input.id, user.id);
    if (result.isFailure()) throwMcpFailure(result);

    const { experiment } = result.value;
    return zGetExperimentToolOutput.parse({
      ...experiment,
      owner: { id: experiment.organizationId, name: experiment.organizationName ?? null },
      url: this.linkToExperiment(experiment.id, experiment.status === "archived"),
    });
  }

  private linkToExperiment(id: string, archived = false) {
    return new URL(experimentPath(id, archived), this.config.getOrThrow<string>("email.baseUrl"))
      .href;
  }
}
