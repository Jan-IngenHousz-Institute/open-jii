import { Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import type { McpContext } from "@nestjs/mcp";
import type { z } from "zod";

import {
  zDraftValidation,
  zValidateProtocolJson,
} from "@repo/api/domains/agent-change/draft.schema";
import type { DraftDiagnostic } from "@repo/api/domains/agent-change/draft.schema";
import { validateProtocolJson } from "@repo/api/domains/protocol/protocol-validator";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import { schemaDiagnostics, validationResult } from "./draft-diagnostics";
import { checkDraftLimits } from "./draft-limits";
import { McpCaller } from "./mcp-caller";

function* protocolDiagnostics(issues: z.ZodIssue[]): Generator<DraftDiagnostic> {
  for (const issue of issues) yield* schemaDiagnostics(issue, ["code"]);
}

@Injectable()
export class ValidateProtocolJsonTool {
  constructor(private readonly caller: McpCaller) {}

  @Tool({
    ...TOOL_REGISTRY.validate_protocol_json,
    inputSchema: zValidateProtocolJson,
    outputSchema: zDraftValidation,
  })
  async validate({ family, code }: z.infer<typeof zValidateProtocolJson>, context: McpContext) {
    await this.caller.resolve(context);
    const limit = checkDraftLimits("code", code);
    if (limit) return limit;
    if (family !== "multispeq") {
      return validationResult("code", [
        {
          level: "error",
          code: "unsupported-family",
          path: ["family"],
          message:
            "Only MultispeQ protocols can be checked here. Review the code against the selected device family's specification.",
        },
      ]);
    }
    const result = validateProtocolJson(code);
    return validationResult("code", protocolDiagnostics(result.error ?? []), result.success);
  }
}
