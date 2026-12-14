import { AgentFunction, AiModule } from "@nestjs/ai";
import type { AgentFunctionContext } from "@nestjs/ai";
import { FakeModel } from "@nestjs/ai/testing";
import { AiAgents, AiWorkflowsModule } from "@nestjs/ai/workflows";
import { Injectable } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import {
  Workflow,
  WorkflowClient,
  WorkflowsModule,
  WorkflowStorage,
  WorkflowWorker,
} from "@nestjs/workflows";
import type { WorkflowContext } from "@nestjs/workflows";
import { fromDrizzle, PostgresWorkflowStore } from "@nestjs/workflows/postgres";
import { z } from "zod";

import { createSecondaryDatabase } from "@repo/database";

@Injectable()
class Writes {
  readonly calls: string[] = [];

  @AgentFunction({ name: "save_note", inputSchema: z.object({ text: z.string() }) })
  save(input: { text: string }, context: AgentFunctionContext) {
    this.calls.push(input.text);
    return { key: context.idempotencyKey };
  }
}

@Workflow("note-approval")
class NoteApproval {
  constructor(private readonly agents: AiAgents) {}

  run(ctx: WorkflowContext, prompt: string) {
    return this.agents.run(ctx, {
      prompt,
      tools: ["save_note"],
      approve: ["save_note"],
      maxSteps: 2,
    });
  }
}

async function boot(model: FakeModel, migrate: boolean) {
  const connection = createSecondaryDatabase();
  const app = await Test.createTestingModule({
    imports: [
      WorkflowsModule.forRoot({ worker: false, retry: false }),
      AiModule.forRoot({ models: { default: model } }),
      AiWorkflowsModule,
    ],
    providers: [
      Writes,
      NoteApproval,
      {
        provide: PostgresWorkflowStore,
        inject: [WorkflowStorage],
        useFactory: (storage: WorkflowStorage) =>
          new PostgresWorkflowStore(
            {
              executor: fromDrizzle(connection.database),
              schema: "nest_workflows_spike",
              migrate,
            },
            storage,
          ),
      },
    ],
  }).compile();
  await app.init();
  return {
    client: app.get(WorkflowClient),
    agents: app.get(AiAgents),
    worker: app.get(WorkflowWorker),
    writes: app.get(Writes),
    async close() {
      await app.close();
      await connection.close();
    },
  };
}

it.each(["approve", "reject"] as const)(
  "resumes after a Nest restart to %s a pending write",
  async (decision) => {
    const input = { text: "Water the seedlings" };
    const firstModel = new FakeModel([{ toolCalls: [{ name: "save_note", input }] }]);
    const first = await boot(firstModel, true);
    const { id } = await first.client.start(NoteApproval, "Record a note");
    try {
      await first.worker.drain();
      expect((await first.client.getStatus(id))?.status).toBe("suspended");
      expect(await first.agents.pendingApprovals(id)).toMatchObject([
        { toolName: "save_note", input },
      ]);
      expect(first.writes.calls).toEqual([]);
      expect(firstModel.calls).toHaveLength(1);
    } finally {
      await first.close();
    }

    const nextModel = new FakeModel(["Finished"]);
    const next = await boot(nextModel, false);
    try {
      const [pending] = await next.agents.pendingApprovals(id);
      expect(pending).toMatchObject({ runId: id, toolName: "save_note", input });
      if (decision === "approve") await next.agents.approve(pending.key);
      else await next.agents.reject(pending.key, { reason: "Wrong experiment" });
      await next.worker.drain();
      expect((await next.client.getStatus(id))?.status).toBe("completed");
      expect(await next.agents.pendingApprovals(id)).toEqual([]);
      expect(next.writes.calls).toEqual(decision === "approve" ? [input.text] : []);
      expect(nextModel.calls).toHaveLength(1);
      const [result] = nextModel.calls[0].toolResults;
      expect(result.toolName).toBe("save_note");
      if (decision === "approve") {
        expect(z.object({ key: z.string().min(1) }).safeParse(result.output).success).toBe(true);
      } else {
        expect(result.output).toContain("Wrong experiment");
      }
    } finally {
      await next.close();
    }
  },
);
