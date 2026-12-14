import type { z } from "zod";

import {
  MAX_DIAGNOSTIC_LABEL,
  MAX_DRAFT_DIAGNOSTICS,
} from "@repo/api/domains/agent-change/draft.schema";
import type { DraftDiagnostic, DraftValidation } from "@repo/api/domains/agent-change/draft.schema";

function label(value: string) {
  return value.length > MAX_DIAGNOSTIC_LABEL
    ? value.slice(0, MAX_DIAGNOSTIC_LABEL - 1).replace(/[\uD800-\uDBFF]$/u, "") + "…"
    : value;
}

export function validationResult(
  root: "cells" | "code",
  issues: Iterable<DraftDiagnostic>,
  ok = false,
): DraftValidation {
  const diagnostics: DraftDiagnostic[] = [];
  for (const issue of issues) {
    if (diagnostics.length === MAX_DRAFT_DIAGNOSTICS) {
      diagnostics[MAX_DRAFT_DIAGNOSTICS - 1] = {
        level: "warning",
        code: "diagnostics-truncated",
        path: [root],
        message: "More issues remain. Review these diagnostics and validate again.",
      };
      break;
    }
    const path = issue.path.map((part) => (typeof part === "string" ? label(part) : part));
    const field = path.findLast((part) => typeof part === "string");
    diagnostics.push({
      ...issue,
      path,
      field,
      cellId: issue.cellId && label(issue.cellId),
    });
  }
  return { ok, diagnostics };
}

export function* schemaDiagnostics(
  issue: z.ZodIssue,
  prefix: DraftDiagnostic["path"],
  cellId?: string,
): Generator<DraftDiagnostic> {
  const path = [...prefix, ...issue.path.filter((part) => typeof part !== "symbol")];
  const base = { level: "error", cellId, code: issue.code } as const;
  if (issue.code === "unrecognized_keys") {
    for (const key of issue.keys) {
      yield {
        ...base,
        path: [...path, key],
        message: "Unknown field. Remove it or correct its name.",
      };
    }
    return;
  }
  if (issue.code === "custom" && typeof issue.params?.diagnosticCode === "string") {
    yield { ...base, code: issue.params.diagnosticCode, path, message: issue.message + "." };
    return;
  }
  yield { ...base, path, message: repairMessage(issue) };
}

function repairMessage(issue: z.ZodIssue) {
  switch (issue.code) {
    case "invalid_type":
      return `Expected ${issue.expected}. Supply that type and validate again.`;
    case "invalid_union":
      if (issue.path.at(-1) === "type") return issue.message + ". Choose a listed cell type.";
      return "This value has the wrong format. Check the allowed forms for this field and retry.";
    case "too_small":
      if (issue.origin === "number") {
        return `Use a number ${issue.inclusive ? "at least" : "greater than"} ${issue.minimum}.`;
      }
      break;
    case "too_big":
      if (issue.origin === "number") {
        return `Use a number ${issue.inclusive ? "at most" : "less than"} ${issue.maximum}.`;
      }
      break;
  }
  return label(issue.message) + ". Correct this value and validate again.";
}
