import { Injectable, Inject } from "@nestjs/common";

import { and, eq, flows } from "@repo/database";
import type { DatabaseInstance, DbOrTx } from "@repo/database";

import { AppError, Result, tryCatch } from "../../../common/utils/fp-utils";
import { atRevision } from "../../../common/utils/row-revision";
import type { FlowDto, FlowGraphDto } from "../models/flow.model";

@Injectable()
export class FlowRepository {
  constructor(
    @Inject("DATABASE")
    private readonly database: DatabaseInstance,
  ) {}

  async getByExperimentId(experimentId: string): Promise<Result<FlowDto | null>> {
    return tryCatch(async () => {
      const result = await this.database
        .select()
        .from(flows)
        .where(eq(flows.experimentId, experimentId))
        .limit(1);
      if (result.length === 0) return null;
      const row = result[0];
      return row as FlowDto;
    });
  }

  async create(experimentId: string, graph: FlowGraphDto): Promise<Result<FlowDto>> {
    return tryCatch(async () => {
      const inserted = await this.database
        .insert(flows)
        .values({ experimentId, graph })
        .returning();
      const row = inserted[0];
      return row as FlowDto;
    });
  }

  async update(
    experimentId: string,
    graph: FlowGraphDto,
    expectedRevision?: string,
  ): Promise<Result<FlowDto>> {
    return tryCatch(async () => {
      const updated = await this.database
        .update(flows)
        .set({ graph })
        .where(
          and(eq(flows.experimentId, experimentId), atRevision(flows.revision, expectedRevision)),
        )
        .returning();
      if (updated.length === 0 && expectedRevision !== undefined) throw AppError.staleSource();
      const row = updated[0];
      return row as FlowDto;
    });
  }

  // Race-free via ON CONFLICT against the unique experiment_id constraint.
  async upsert(
    experimentId: string,
    graph: FlowGraphDto,
    executor: DbOrTx = this.database,
  ): Promise<Result<FlowDto>> {
    return tryCatch(async () => {
      const rows = await executor
        .insert(flows)
        .values({ experimentId, graph })
        .onConflictDoUpdate({
          target: flows.experimentId,
          set: { graph },
        })
        .returning();
      return rows[0] as FlowDto;
    });
  }

  async deleteByExperimentId(
    experimentId: string,
    executor: DbOrTx = this.database,
  ): Promise<Result<void>> {
    return tryCatch(async () => {
      await executor.delete(flows).where(eq(flows.experimentId, experimentId));
    });
  }
}
