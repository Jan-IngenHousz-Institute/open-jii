import { ORPCError } from "@orpc/nest";

import {
  MAX_RUN_RESULT_BYTES,
  MAX_RUN_STEPS,
  MAX_STEP_OUTPUT_BYTES,
  zRecordRunResult,
  zStoredRunReport,
} from "@repo/api/domains/agent-change/run-result.schema";
import type { RecordRunResult, RunStep } from "@repo/api/domains/agent-change/run-result.schema";

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

function omitOutput(step: RunStep) {
  delete step.output;
  step.outputTruncated = true;
}

function shortenError(step: RunStep) {
  const error = step.error;
  if (!error) return;
  const marker = " [truncated]";
  let shortened = false;
  if (step.kind === "macro" && step.error?.availableInputKeys) {
    const keys = step.error.availableInputKeys;
    let size = 0;
    const end = keys.findIndex((key) => (size += bytes(key) + 1) > 4096);
    if (end >= 0) {
      keys.splice(end);
      shortened = true;
    }
  }
  if (bytes(error.message) > 4096) {
    error.message = Array.from(error.message).slice(0, 1000).join("");
    shortened = true;
  }
  if (shortened) error.message += marker;
}

function checkOutcome(report: RecordRunResult) {
  const index = report.steps.findIndex(
    (step) => step.status === "failed" || step.status === "stopped",
  );
  if (index < 0) return;
  const terminal = report.steps[index];
  if (report.stopReason !== (terminal.status === "failed" ? "cell_failed" : "cell_stopped")) {
    throw new ORPCError("BAD_REQUEST", {
      message: "The stop reason does not match the final cell.",
    });
  }
  const finishedDevices = new Set([terminal.deviceIndex]);
  for (const step of report.steps.slice(index + 1)) {
    if (
      step.cellId !== terminal.cellId ||
      step.kind !== terminal.kind ||
      terminal.deviceIndex === undefined ||
      step.deviceIndex === undefined ||
      finishedDevices.has(step.deviceIndex)
    ) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Only in-flight devices in the same cell may finish after a failure.",
      });
    }
    finishedDevices.add(step.deviceIndex);
  }
}

export function boundReport(input: RecordRunResult) {
  const parsed = zRecordRunResult.safeParse(input);
  if (!parsed.success) throw new ORPCError("BAD_REQUEST");
  const report = parsed.data;
  checkOutcome(report);
  for (const step of report.steps) {
    if (step.output !== undefined && bytes(step.output) > MAX_STEP_OUTPUT_BYTES) omitOutput(step);
  }
  let size = bytes(report);
  for (const step of report.steps) {
    if (size <= MAX_RUN_RESULT_BYTES) break;
    if (step.output !== undefined) {
      const before = bytes(step);
      omitOutput(step);
      size += bytes(step) - before;
    }
  }
  if (size > MAX_RUN_RESULT_BYTES) report.steps.forEach(shortenError);
  if (report.steps.length > MAX_RUN_STEPS || bytes(report) > MAX_RUN_RESULT_BYTES) {
    report.stepsTruncated = true;
    const steps = report.steps;
    report.steps = [];
    let remaining = MAX_RUN_RESULT_BYTES - bytes(report);
    const priority = (step: RunStep) =>
      step.status === "failed" || step.status === "stopped" ? 2 : step.kind === "branch" ? 1 : 0;
    const keep = new Set<number>();
    for (const index of steps
      .map((_, i) => i)
      .sort((a, b) => priority(steps[b]) - priority(steps[a]) || b - a)) {
      if (keep.size === MAX_RUN_STEPS) break;
      const cost = bytes(steps[index]) + (keep.size ? 1 : 0);
      if (cost <= remaining) {
        keep.add(index);
        remaining -= cost;
      }
    }
    report.steps = steps.filter((_, index) => keep.has(index));
  }
  const bounded = zStoredRunReport.safeParse(report);
  if (!bounded.success)
    throw new ORPCError("PAYLOAD_TOO_LARGE", {
      message: "Required run details exceed the report budget.",
    });
  return bounded.data;
}
