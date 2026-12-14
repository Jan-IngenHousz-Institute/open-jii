import { z } from "zod";

import { zExperimentFlowGraph, zExperimentFlowGraphInput } from "../experiment.schema.ts";

export const zExperimentFlow = z.object({
  id: z.string().guid(),
  experimentId: z.string().guid(),
  graph: zExperimentFlowGraph,
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const zExperimentUpsertFlowBody = zExperimentFlowGraphInput;

export type ExperimentFlow = z.infer<typeof zExperimentFlow>;
export type ExperimentUpsertFlowBody = z.infer<typeof zExperimentUpsertFlowBody>;
