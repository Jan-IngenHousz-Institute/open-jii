import { Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import type { McpContext } from "@nestjs/mcp";
import { z } from "zod";

import {
  zExperiment,
  zExperimentIdPathParam,
} from "@repo/api/domains/experiment/experiment.schema";
import { MCP_SCOPES } from "@repo/auth/mcp";

import { CanAccess } from "../../authorization/can-access.decorator";
import { formatDates, formatDatesList } from "../../common/utils/date-formatter";
import { mcpUserId, throwMcpFailure } from "../../mcp/mcp-caller";
import { GetExperimentUseCase } from "../application/use-cases/get-experiment/get-experiment";
import { ListExperimentsUseCase } from "../application/use-cases/list-experiments/list-experiments";
import { UpdateExperimentUseCase } from "../application/use-cases/update-experiment/update-experiment";

const zListExperimentsInput = z.object({
  search: z.string().trim().max(200).optional().describe("Words from the name or description"),
  scope: z
    .enum(["all", "related"])
    .optional()
    .describe("`related` keeps only experiments the researcher belongs to; default `all`"),
  page: z.number().int().min(1).optional().describe("1-based page, default 1"),
  pageSize: z.number().int().min(1).max(50).optional().describe("Rows per page, default 20"),
});

const zExperimentSummary = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  status: z.string(),
  visibility: z.string(),
  organizationName: z.string().nullish(),
  updatedAt: z.string(),
});

const zListExperimentsOutput = z.object({
  experiments: z.array(zExperimentSummary),
  totalCount: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
});

const zDescribeExperimentInput = zExperimentIdPathParam.extend({
  description: z.string().max(10_000).describe("The new description, replacing the current one"),
});

@Injectable()
export class ExperimentTools {
  constructor(
    private readonly listExperimentsUseCase: ListExperimentsUseCase,
    private readonly getExperimentUseCase: GetExperimentUseCase,
    private readonly updateExperimentUseCase: UpdateExperimentUseCase,
  ) {}

  @Tool({
    name: "list_experiments",
    title: "List experiments",
    description:
      "Lists the experiments the researcher can open, newest first: their own, their " +
      "organisations', ones shared with them and public ones. Returns summaries; read one " +
      "with get_experiment.",
    inputSchema: zListExperimentsInput,
    outputSchema: zListExperimentsOutput,
    annotations: { readOnlyHint: true, openWorldHint: false },
  })
  async listExperiments(input: z.infer<typeof zListExperimentsInput>, context: McpContext) {
    const page = input.page ?? 1;
    const pageSize = input.pageSize ?? 20;
    const result = await this.listExperimentsUseCase.executePaginated(
      mcpUserId(context),
      page,
      pageSize,
      input.scope ?? "all",
      undefined,
      input.search,
    );
    if (result.isFailure()) return throwMcpFailure(result);

    return {
      experiments: formatDatesList(result.value.items).map((experiment) => ({
        id: experiment.id,
        name: experiment.name,
        description: experiment.description,
        status: experiment.status,
        visibility: experiment.visibility,
        organizationName: experiment.organizationName,
        updatedAt: experiment.updatedAt,
      })),
      totalCount: result.value.totalCount,
      page,
      pageSize,
    };
  }

  @CanAccess({ resource: "experiment", action: "read" })
  @Tool({
    name: "get_experiment",
    title: "Get an experiment",
    description: "Reads one experiment by id: its description, status, visibility and owner.",
    inputSchema: zExperimentIdPathParam,
    outputSchema: zExperiment,
    annotations: { readOnlyHint: true, openWorldHint: false },
  })
  async getExperiment(input: z.infer<typeof zExperimentIdPathParam>, context: McpContext) {
    const result = await this.getExperimentUseCase.execute(input.id, mcpUserId(context));
    if (result.isFailure()) return throwMcpFailure(result);
    return formatDates(result.value);
  }

  @CanAccess({ resource: "experiment", action: "update" })
  @Tool({
    name: "describe_experiment",
    title: "Rewrite an experiment's description",
    description:
      "Replaces an experiment's description. Changes what every collaborator sees, so " +
      "confirm the wording with the researcher first.",
    inputSchema: zDescribeExperimentInput,
    outputSchema: zExperiment,
    scopes: [MCP_SCOPES.write],
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
  })
  async describeExperiment(input: z.infer<typeof zDescribeExperimentInput>) {
    const result = await this.updateExperimentUseCase.execute(input.id, {
      description: input.description,
    });
    if (result.isFailure()) return throwMcpFailure(result);
    return formatDates(result.value);
  }
}
