import { ORPCError } from "@orpc/nest";

import {
  MAX_RUN_RESULT_BYTES,
  MAX_RUN_STEPS,
  MAX_STEP_OUTPUT_BYTES,
  runVisits,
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

export function boundReport(input: RecordRunResult) {
  const parsed = zRecordRunResult.safeParse(input);
  if (!parsed.success) throw new ORPCError("BAD_REQUEST");
  const report = parsed.data;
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
    const visits = runVisits(report.steps);
    report.steps = [];
    let remaining = MAX_RUN_RESULT_BYTES - bytes(report);
    let kept = 0;
    const priority = (visit: RunStep[]) =>
      visit.some((step) => step.status === "failed" || step.status === "stopped")
        ? 2
        : visit[0].kind === "branch"
          ? 1
          : 0;
    const keep = new Set<number>();
    for (const index of visits
      .map((_, i) => i)
      .sort((a, b) => priority(visits[b]) - priority(visits[a]) || b - a)) {
      if (kept === MAX_RUN_STEPS) break;
      const visit = visits[index];
      const cost = bytes(visit) - 2 + (kept ? 1 : 0);
      if (cost <= remaining && kept + visit.length <= MAX_RUN_STEPS) {
        keep.add(index);
        kept += visit.length;
        remaining -= cost;
      }
    }
    report.steps = visits.filter((_, index) => keep.has(index)).flat();
  }
  const bounded = zStoredRunReport.safeParse(report);
  if (!bounded.success)
    throw new ORPCError("PAYLOAD_TOO_LARGE", {
      message: "Required run details exceed the report budget.",
    });
  return bounded.data;
}
