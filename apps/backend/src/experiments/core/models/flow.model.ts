import { createSelectSchema } from "drizzle-zod";
import type { z } from "zod";

import { zExperimentFlowGraph } from "@repo/api/domains/experiment/experiment.schema";
import { zRowRevision } from "@repo/api/shared/revision";
import { flows } from "@repo/database";

export const flowGraphSchema = zExperimentFlowGraph;
export type FlowGraphDto = z.infer<typeof flowGraphSchema>;

export const flowSchema = createSelectSchema(flows).extend({
  revision: zRowRevision,
  graph: flowGraphSchema,
});
export type FlowDto = z.infer<typeof flowSchema>;
