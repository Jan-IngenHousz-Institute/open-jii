import { z } from "zod";

import { zRegisterableDeviceType } from "../iot/iot.schema.ts";
import { zMacroExecutionResponse } from "../macro/macro.schema.ts";
import { zJsonValue } from "../protocol/protocol.schema.ts";
import { zRevision } from "./draft.schema.ts";

export const MAX_STEP_OUTPUT_BYTES = 4096;
export const RUN_RESULT_BODY_LIMIT_BYTES = 512 * 1024;
export const MAX_RUN_RESULT_BYTES = 256 * 1024;
export const MAX_RUN_STEPS = 256;

function jsonBytes(value: unknown) {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}

const zMacroError = zMacroExecutionResponse
  .pick({ errorKind: true, message: true, missingKey: true, availableInputKeys: true })
  .required({ errorKind: true, message: true })
  .strict()
  .refine(
    (error) =>
      error.missingKey === undefined ||
      (error.errorKind === "missing_input" &&
        !error.availableInputKeys?.includes(error.missingKey)),
    { path: ["missingKey"], message: "A missing input cannot be an available key" },
  );

const zCodeSource = zMacroExecutionResponse.shape.codeSource.unwrap();
const zExecutedCode = z.strictObject({
  id: zMacroExecutionResponse.shape.macro_id,
  codeHash: zMacroExecutionResponse.shape.codeHash.unwrap(),
});

const zExecutedMacro = z.discriminatedUnion("codeSource", [
  zExecutedCode.extend({
    codeSource: zCodeSource.extract(["saved"]),
    updatedAt: zMacroExecutionResponse.shape.updatedAt.unwrap(),
  }),
  zExecutedCode.extend({ codeSource: zCodeSource.extract(["snapshot"]) }),
  zExecutedCode.extend({ codeSource: zCodeSource.extract(["inline"]) }),
]);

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
  output: zJsonValue.optional(),
  outputTruncated: z.boolean().optional(),
  error: zCellError.optional(),
});

export const zRunStep = z
  .discriminatedUnion("kind", [
    zStep.extend({ kind: z.literal("question") }),
    zStep.extend({ kind: z.literal("command") }),
    zStep.extend({
      kind: z.literal("protocol"),
      protocol: z.strictObject({ id: z.guid(), codeHash: z.hash("sha256") }).optional(),
    }),
    zStep.extend({
      kind: z.literal("macro"),
      macro: zExecutedMacro.optional(),
      error: zMacroError.optional(),
    }),
    zStep.extend({ kind: z.literal("branch"), branch: zBranchDecision.optional() }),
  ])
  .superRefine((step, ctx) => {
    if (step.status !== "stopped") {
      if ((step.kind === "command" || step.kind === "protocol") && step.deviceIndex === undefined)
        ctx.addIssue({ code: "custom", path: ["deviceIndex"], message: "Identify the device" });
      if (step.kind === "protocol" && !step.protocol)
        ctx.addIssue({
          code: "custom",
          path: ["protocol"],
          message: "Identify the executed protocol",
        });
    }
    if ((step.status === "ok" || step.status === "skipped") && step.error) {
      ctx.addIssue({
        code: "custom",
        path: ["error"],
        message: "Only failed or stopped steps have errors",
      });
    }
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

const zDraftRevision = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("saved"), revision: zRevision }),
  z.strictObject({
    kind: z.literal("unsaved"),
    baseRevision: zRevision,
    cellsHash: z.hash("sha256"),
  }),
]);

// A cell succeeds when any device succeeds. A repeated device starts a new visit.
export function runVisits(steps: RunStep[]): RunStep[][] {
  const visits: RunStep[][] = [];
  for (let index = 0; index < steps.length; ) {
    const first = steps[index++];
    const visit = [first];
    if (first.deviceIndex !== undefined && ["protocol", "macro", "command"].includes(first.kind)) {
      const devices = new Set([first.deviceIndex]);
      while (index < steps.length) {
        const next = steps[index];
        if (
          next.cellId !== first.cellId ||
          next.kind !== first.kind ||
          next.deviceIndex === undefined ||
          devices.has(next.deviceIndex)
        )
          break;
        devices.add(next.deviceIndex);
        visit.push(next);
        index++;
      }
    }
    visits.push(visit);
  }
  return visits;
}

export const zRecordRunResult = z
  .strictObject({
    workbookId: z.guid(),
    runId: z.guid(),
    draftRevision: zDraftRevision,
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
    stopReason: z.enum([
      "completed",
      "cell_failed",
      "cell_stopped",
      "cancelled",
      "device_disconnected",
    ]),
    steps: z.array(zRunStep),
    stepsTruncated: z.boolean(),
  })
  .superRefine((run, ctx) => {
    if (!run.steps.length && (run.stopReason === "completed" || run.stopReason === "cell_failed")) {
      ctx.addIssue({ code: "custom", path: ["steps"], message: "Include the visited cells" });
    }
    const visits = runVisits(run.steps);
    let terminal: "cell_failed" | "cell_stopped" | undefined;
    for (const visit of visits) {
      if (terminal) {
        ctx.addIssue({
          code: "custom",
          path: ["steps"],
          message: "Only sibling devices may finish a terminal cell",
        });
        break;
      }
      if (visit.some((step) => step.status === "ok")) continue;
      if (visit.some((step) => step.status === "failed")) terminal = "cell_failed";
      else if (visit.some((step) => step.status === "stopped")) terminal = "cell_stopped";
    }
    if (
      terminal
        ? run.stopReason !== terminal
        : run.stopReason === "cell_failed" || run.stopReason === "cell_stopped"
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["stopReason"],
        message: "The stop reason must match the final cell",
      });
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
  });

// The editor may upload extra context. Only the bounded form can be stored or read.
export const zStoredRunReport = zRecordRunResult.superRefine((run, ctx) => {
  if (run.steps.length > MAX_RUN_STEPS) {
    ctx.addIssue({ code: "custom", path: ["steps"], message: "Too many steps" });
  }
  run.steps.forEach((step, index) => {
    if (step.output !== undefined && jsonBytes(step.output) > MAX_STEP_OUTPUT_BYTES) {
      ctx.addIssue({
        code: "custom",
        path: ["steps", index, "output"],
        message: "Step output too large",
      });
    }
  });
  if (jsonBytes(run) > MAX_RUN_RESULT_BYTES) {
    ctx.addIssue({ code: "custom", message: "Run result too large" });
  }
});

export const zRunResult = z
  .strictObject({
    report: zStoredRunReport,
    ranBy: z.guid(),
    organizationId: z.guid(),
    visibility: z.literal("private"),
    recordedAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
  })
  .refine((result) => Date.parse(result.expiresAt) > Date.parse(result.recordedAt), {
    path: ["expiresAt"],
    message: "Expiry must follow receipt",
  });

export type RunStep = z.infer<typeof zRunStep>;
export type RecordRunResult = z.infer<typeof zRecordRunResult>;
export type RunResult = z.infer<typeof zRunResult>;
