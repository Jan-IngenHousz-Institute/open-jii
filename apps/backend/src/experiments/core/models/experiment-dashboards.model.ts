import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import { z } from "zod";

import {
  zExperimentDashboardLayout,
  zExperimentDashboardWidget,
} from "@repo/api/domains/experiment/dashboards/experiment-dashboards.schema";
import { zRowRevision } from "@repo/api/shared/revision";
import { experimentDashboards } from "@repo/database";

// Override the JSONB columns with the typed Zod schemas so DTOs flow through
// drizzle with the same shape the API contract expects. Mirrors the pattern
// used by the visualizations model.
export const createExperimentDashboardSchema = createInsertSchema(experimentDashboards)
  .omit({
    id: true,
    revision: true,
    experimentId: true,
    createdAt: true,
    updatedAt: true,
    createdBy: true,
  })
  .extend({
    layout: zExperimentDashboardLayout.partial().optional(),
    widgets: z.array(zExperimentDashboardWidget).optional(),
  });

export const updateExperimentDashboardSchema = createInsertSchema(experimentDashboards)
  .partial()
  .omit({
    id: true,
    revision: true,
    experimentId: true,
    createdAt: true,
    updatedAt: true,
    createdBy: true,
  })
  .extend({
    expectedRevision: zRowRevision.optional(),
    layout: zExperimentDashboardLayout.partial().optional(),
    widgets: z.array(zExperimentDashboardWidget).optional(),
  });

export const selectExperimentDashboardSchema = createSelectSchema(experimentDashboards)
  .omit({ searchVector: true })
  .extend({
    revision: zRowRevision,
    layout: zExperimentDashboardLayout,
    widgets: z.array(zExperimentDashboardWidget),
    createdByName: z.string().optional(),
  });

export type CreateExperimentDashboardDto = z.infer<typeof createExperimentDashboardSchema>;
export type UpdateExperimentDashboardDto = z.infer<typeof updateExperimentDashboardSchema>;
export type ExperimentDashboardDto = z.infer<typeof selectExperimentDashboardSchema>;
