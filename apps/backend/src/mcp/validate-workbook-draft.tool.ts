import { Inject, Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import type { McpContext } from "@nestjs/mcp";
import type { z } from "zod";

import {
  zAgentWorkbookCells,
  zDraftValidation,
  zValidateWorkbookDraft,
} from "@repo/api/domains/agent-change/draft.schema";
import type { DraftDiagnostic } from "@repo/api/domains/agent-change/draft.schema";
import type { SensorFamily } from "@repo/api/domains/protocol/protocol.schema";
import type { WorkbookCell } from "@repo/api/domains/workbook/workbook-cells.schema";
import { validateWorkbook } from "@repo/api/transforms/validate-workbook";
import type {
  WorkbookIssueCode,
  WorkbookValidationContext,
} from "@repo/api/transforms/validate-workbook";
import { and, eq, inArray, macros, or, protocols } from "@repo/database";
import type { DatabaseInstance } from "@repo/database";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import { readingResourceCondition } from "../common/utils/resource-access-scope";
import { resourceColumns } from "../common/utils/search-listing";
import { schemaDiagnostics, validationResult } from "./draft-diagnostics";
import { checkDraftLimits } from "./draft-limits";
import { McpCaller } from "./mcp-caller";

type Draft = z.infer<typeof zValidateWorkbookDraft>;

const messages = {
  "dangling-branch-source":
    "The condition refers to a missing cell. Set sourceCellId to an existing cell ID.",
  "dangling-branch-goto":
    "The branch jumps to a missing cell. Set gotoCellId to an existing cell ID or remove the jump.",
  "missing-protocol": "Protocol unavailable. Choose a saved protocol you can open.",
  "missing-macro": "Macro unavailable. Choose a saved macro you can open.",
  "macro-without-input":
    "No measurement precedes this macro. Add a protocol or command before it if it needs input.",
  "mixed-sensor-families":
    "The protocols use different sensor families. Check that you can connect all the required devices.",
} satisfies Record<WorkbookIssueCode, string>;

function* cellDiagnostics(cells: Draft["cells"], issues: z.ZodIssue[]): Generator<DraftDiagnostic> {
  for (const issue of issues) {
    const index = issue.path[0];
    const cell = typeof index === "number" ? cells[index] : undefined;
    const id =
      cell && typeof cell === "object" && "id" in cell && typeof cell.id === "string"
        ? cell.id
        : undefined;
    yield* schemaDiagnostics(issue, ["cells"], id);
  }
}

@Injectable()
export class ValidateWorkbookDraftTool {
  constructor(
    private readonly caller: McpCaller,
    @Inject("DATABASE") private readonly db: DatabaseInstance,
  ) {}

  @Tool({
    ...TOOL_REGISTRY.validate_workbook_draft,
    inputSchema: zValidateWorkbookDraft,
    outputSchema: zDraftValidation,
  })
  async validate({ cells }: Draft, context: McpContext) {
    const limit = checkDraftLimits("cells", cells);
    const { id } = await this.caller.resolve(context);
    if (limit) return limit;
    const parsed = zAgentWorkbookCells.safeParse(cells);
    if (!parsed.success)
      return validationResult("cells", cellDiagnostics(cells, parsed.error.issues));

    const references = await this.readableReferences(id, parsed.data);
    const { issues } = validateWorkbook(parsed.data, {
      ...references,
      reportEachBranchField: true,
    });
    const diagnostics: DraftDiagnostic[] = issues.map(({ level, code, path, cellId }) => ({
      level,
      code,
      path,
      cellId,
      message: messages[code],
    }));
    for (const [index, cell] of parsed.data.entries()) {
      if (
        cell.type === "branch" &&
        cell.defaultPathId &&
        !cell.paths.some((path) => path.id === cell.defaultPathId)
      ) {
        diagnostics.push({
          level: "error",
          code: "dangling-branch-default",
          cellId: cell.id,
          path: ["cells", index, "defaultPathId"],
          message:
            "The default path is missing. Set defaultPathId to a path on this branch or remove the default.",
        });
      }
    }
    diagnostics.sort((a, b) => Number(a.level === "warning") - Number(b.level === "warning"));
    return validationResult(
      "cells",
      diagnostics,
      diagnostics.every((d) => d.level !== "error"),
    );
  }

  private async readableReferences(
    userId: string,
    cells: WorkbookCell[],
  ): Promise<WorkbookValidationContext> {
    const protocolIds = new Set<string>();
    const macroIds = new Set<string>();
    for (const cell of cells) {
      if (cell.type === "protocol") protocolIds.add(cell.payload.protocolId.toLowerCase());
      if (cell.type === "macro") macroIds.add(cell.payload.macroId.toLowerCase());
    }

    const readable = (type: "protocol" | "macro") => {
      const scope = resourceColumns(this.db, type, userId);
      return or(eq(scope.visibilityColumn, "public"), readingResourceCondition(scope));
    };
    const [availableProtocols, availableMacros] = await Promise.all([
      protocolIds.size
        ? this.db
            .select({ id: protocols.id, family: protocols.family })
            .from(protocols)
            .where(and(inArray(protocols.id, [...protocolIds]), readable("protocol")))
        : [],
      macroIds.size
        ? this.db
            .select({ id: macros.id })
            .from(macros)
            .where(and(inArray(macros.id, [...macroIds]), readable("macro")))
        : [],
    ]);
    const families = new Map<string, SensorFamily>();
    for (const { id, family } of availableProtocols) families.set(id, family);
    const found = new Set<string>();
    for (const { id } of availableMacros) found.add(id);
    const references: WorkbookValidationContext = { protocols: {}, macros: {} };
    for (const cell of cells) {
      if (cell.type === "protocol") {
        const { protocolId } = cell.payload;
        const family = families.get(protocolId.toLowerCase());
        if (family) references.protocols[protocolId] = { family };
      }
      if (cell.type === "macro" && found.has(cell.payload.macroId.toLowerCase())) {
        references.macros[cell.payload.macroId] = true;
      }
    }
    return references;
  }
}
