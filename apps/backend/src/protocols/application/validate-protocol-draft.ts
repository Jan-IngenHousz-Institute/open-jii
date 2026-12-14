import type { z } from "zod";

import type {
  zValidateProtocolJson,
  DraftDiagnostic,
} from "@repo/api/domains/agent-change/draft.schema";
import { validateProtocolJson } from "@repo/api/domains/protocol/protocol-validator";

import { schemaDiagnostics, validationResult } from "../../common/utils/draft-diagnostics";
import { checkDraftLimits } from "../../common/utils/draft-limits";

function* protocolDiagnostics(issues: z.ZodIssue[]): Generator<DraftDiagnostic> {
  for (const issue of issues) {
    if (issue.code !== "unrecognized_keys") yield* schemaDiagnostics(issue, ["code"]);
  }
  for (const issue of issues) {
    if (issue.code !== "unrecognized_keys") continue;
    for (const diagnostic of schemaDiagnostics(issue, ["code"])) {
      yield {
        ...diagnostic,
        level: "warning",
        message:
          "openJII does not know this field. Check it against the firmware reference before removing it.",
      };
    }
  }
}

export function validateProtocolDraft({ family, code }: z.infer<typeof zValidateProtocolJson>) {
  const limit = checkDraftLimits("code", code);
  if (limit) return limit;
  if (family !== "multispeq") {
    return validationResult("code", [
      {
        level: "error",
        code: "unsupported-family",
        path: ["family"],
        message: "openJII checks only MultispeQ protocols here; this protocol was not checked.",
      },
    ]);
  }
  const issues = validateProtocolJson(code).error ?? [];
  const ok = issues.every((issue) => issue.code === "unrecognized_keys");
  return validationResult("code", protocolDiagnostics(issues), ok);
}
