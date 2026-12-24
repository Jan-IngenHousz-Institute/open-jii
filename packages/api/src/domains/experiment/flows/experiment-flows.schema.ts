import { z } from "zod";

import { zExpectedRevision, zRowRevision } from "../../../shared/revision.ts";
import { zExperimentFlowGraph } from "../experiment.schema.ts";

export const zExperimentFlow = z.object({
  id: z.string().guid(),
  experimentId: z.string().guid(),
  graph: zExperimentFlowGraph,
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  revision: zRowRevision.optional(),
});

export const zExperimentUpsertFlowBody = zExperimentFlowGraph;

export const zUpdateExperimentFlowBody = zExperimentFlowGraph.safeExtend({
  expectedRevision: zExpectedRevision,
});

export type ExperimentFlow = z.infer<typeof zExperimentFlow>;
export type ExperimentUpsertFlowBody = z.infer<typeof zExperimentUpsertFlowBody>;
