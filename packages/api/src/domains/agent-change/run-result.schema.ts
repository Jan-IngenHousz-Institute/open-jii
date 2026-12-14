import { z } from "zod";

import { zRegisterableDeviceType } from "../iot/iot.schema.ts";
import { zMacroExecutionResponse } from "../macro/macro.schema.ts";
import { zJsonValue } from "../protocol/protocol.schema.ts";
import { zRevision } from "./draft.schema.ts";

export const MAX_STEP_OUTPUT_BYTES = 4096;
export const MAX_RUN_RESULT_BYTES = 256 * 1024;
export const MAX_RUN_STEPS = 256;

function jsonBytes(value: unknown) {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}

const zMacroError = zMacroExecutionResponse
  .pick({ errorKind: true, message: true, missingKey: true, availableInputKeys: true })
  .required({ errorKind: true, message: true })
  .strict();

const zCellError = z.strictObject({
  errorKind: z.string().min(1),
  message: z.string().min(1),
});

const zBranchDecision = z.strictObject({
  pathId: z.string().nullable(),
  matchedConditionIds: z.array(z.string()),
  usedDefault: z.boolean(),
  nextCellId: z.string().nullable(),
});

const zStep = z.strictObject({
  cellId: z.string().min(1),
  status: z.enum(["ok", "failed", "skipped", "stopped"]),
  deviceIndex: z.int().nonnegative().optional(),
  output: zJsonValue
    .refine((value) => jsonBytes(value) <= MAX_STEP_OUTPUT_BYTES, "Step output too large")
    .optional(),
  outputTruncated: z.boolean().optional(),
  error: zCellError.optional(),
});

export const zRunStep = z
  .discriminatedUnion("kind", [
    zStep.extend({ kind: z.enum(["protocol", "command", "question"]) }),
    zStep.extend({
      kind: z.literal("macro"),
      macro: zMacroExecutionResponse
        .pick({ updatedAt: true, codeHash: true })
        .required({ codeHash: true })
        .extend({ id: z.guid() })
        .strict()
        .optional(),
      error: zMacroError.optional(),
    }),
    zStep.extend({ kind: z.literal("branch"), branch: zBranchDecision.optional() }),
  ])
  .superRefine((step, ctx) => {
    if (step.status === "failed" && !step.error) {
      ctx.addIssue({ code: "custom", path: ["error"], message: "Include the cell failure" });
    }
    if (
      step.kind === "macro" &&
      (step.status === "ok" || step.status === "failed") &&
      !step.macro
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["macro"],
        message: "Identify the executed macro revision",
      });
    }
    if (step.kind === "branch" && step.status === "ok" && !step.branch) {
      ctx.addIssue({ code: "custom", path: ["branch"], message: "Include the branch decision" });
    }
  });

export const zGetRunResult = z.strictObject({
  workbookId: z.guid(),
  runId: z.guid().optional().describe("Omit for the latest accessible run on this workbook"),
});

export const zRecordRunResult = z
  .strictObject({
    workbookId: z.guid(),
    runId: z.guid(),
    draftRevision: zRevision,
    startedAt: z.iso.datetime(),
    finishedAt: z.iso.datetime(),
    devices: z
      .array(
        z.strictObject({
          family: zRegisterableDeviceType,
          transport: z.enum(["web-serial", "web-bluetooth"]),
        }),
      )
      .min(1),
    stopReason: z.enum(["completed", "cell_failed", "cancelled", "device_disconnected"]),
    steps: z.array(zRunStep).max(MAX_RUN_STEPS),
    stepsTruncated: z.boolean(),
  })
  .superRefine((run, ctx) => {
    if (!run.steps.length && (run.stopReason === "completed" || run.stopReason === "cell_failed")) {
      ctx.addIssue({ code: "custom", path: ["steps"], message: "Include the visited cells" });
    }
    if (Date.parse(run.finishedAt) < Date.parse(run.startedAt)) {
      ctx.addIssue({
        code: "custom",
        path: ["finishedAt"],
        message: "Run ended before it started",
      });
    }
    run.steps.forEach((step, index) => {
      if (step.deviceIndex !== undefined && step.deviceIndex >= run.devices.length) {
        ctx.addIssue({
          code: "custom",
          path: ["steps", index, "deviceIndex"],
          message: "Unknown device",
        });
      }
    });
    if (jsonBytes(run) > MAX_RUN_RESULT_BYTES) {
      ctx.addIssue({ code: "custom", message: "Run result too large" });
    }
  });

export const zRunResult = z.strictObject({
  report: zRecordRunResult,
  ranBy: z.guid(),
  organizationId: z.guid(),
  visibility: z.literal("private"),
  recordedAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
});

export type RunStep = z.infer<typeof zRunStep>;
export type RecordRunResult = z.infer<typeof zRecordRunResult>;
export type RunResult = z.infer<typeof zRunResult>;
