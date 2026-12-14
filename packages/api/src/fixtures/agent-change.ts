import { createHash } from "node:crypto";

import type { AgentWorkbookDraft } from "../domains/agent-change/draft.schema.ts";
import type { RecordRunResult, RunStep } from "../domains/agent-change/run-result.schema.ts";
import type { Macro } from "../domains/macro/macro.schema.ts";
import type { Protocol } from "../domains/protocol/protocol.schema.ts";
import type { WorkbookCell } from "../domains/workbook/workbook-cells.schema.ts";

export function agentChangeFixture(createdBy: string) {
  const createdAt = "2026-01-01T10:00:00.000Z";
  const common = {
    createdBy,
    createdAt,
    updatedAt: createdAt,
    organizationId: "11111111-1111-4111-8111-111111111111",
    description: null,
    visibility: "private" as const,
  };
  const protocol: Protocol = {
    ...common,
    id: "22222222-2222-4222-8222-222222222222",
    name: "Recorded light",
    family: "multispeq",
    sortOrder: null,
    code: [{ environmental: [["light_intensity"]] }],
  };
  const macro: Macro = {
    ...common,
    id: "33333333-3333-4333-8333-333333333333",
    name: "Double light",
    filename: "double-light.py",
    language: "python",
    code: Buffer.from('output["doubled"] = 2 * json["light_value"]').toString("base64"),
  };
  const correctedMacro: Macro = {
    ...macro,
    updatedAt: "2026-01-01T10:02:00.000Z",
    code: Buffer.from('output["doubled"] = 2 * json["light"]').toString("base64"),
  };
  const cells: WorkbookCell[] = [
    {
      id: "replicate",
      type: "question",
      name: "Replicate",
      isCollapsed: false,
      isAnswered: false,
      question: { kind: "number", text: "Which replicate?", required: true },
    },
    {
      id: "reading",
      type: "protocol",
      isCollapsed: false,
      payload: { protocolId: protocol.id, version: 1, name: "Reading" },
    },
    {
      id: "double",
      type: "macro",
      isCollapsed: false,
      payload: { macroId: macro.id, language: macro.language, name: macro.name },
    },
    {
      id: "route",
      type: "branch",
      isCollapsed: false,
      paths: [
        {
          id: "bright",
          label: "Bright",
          color: "#ffc000",
          gotoCellId: "finish",
          conditions: [
            {
              id: "above-threshold",
              sourceCellId: "double",
              field: "doubled",
              operator: "gt",
              value: "20",
            },
          ],
        },
      ],
    },
    {
      id: "dim",
      type: "question",
      name: "Shade",
      isCollapsed: false,
      isAnswered: false,
      question: { kind: "open_ended", text: "What shaded the sample?", required: true },
    },
    {
      id: "finish",
      type: "question",
      name: "Notes",
      isCollapsed: false,
      isAnswered: false,
      question: { kind: "open_ended", text: "Any notes?", required: false },
    },
  ];

  const codeHash = (saved: Macro) =>
    createHash("sha256").update(saved.code, "base64").digest("hex");
  // Keep the fixture's JSON keys in RFC 8785 order for the trial digest.
  const correction = {
    change: {
      code: correctedMacro.code,
      expected: { codeHash: codeHash(macro), id: macro.id, revision: "1" },
      kind: "update_macro" as const,
    },
    organizationId: common.organizationId,
    visibility: common.visibility,
  };
  const trial = {
    proposalId: "77777777-7777-4777-8777-777777777777",
    payloadHash: createHash("sha256").update(JSON.stringify(correction)).digest("hex"),
  };
  const draft: AgentWorkbookDraft = {
    cells,
    protocols: [{ id: protocol.id, revision: "1" }],
    macros: [correction.change.expected],
  };
  const reading = { light: 12 };
  const start: RunStep[] = [
    { cellId: "replicate", kind: "question", status: "ok", output: { answer: "1" } },
    {
      cellId: "reading",
      kind: "protocol",
      status: "ok",
      deviceIndex: 0,
      protocol: {
        id: protocol.id,
        codeHash: createHash("sha256").update(JSON.stringify(protocol.code)).digest("hex"),
      },
      output: reading,
    },
  ];
  const failure: RecordRunResult = {
    workbookId: "44444444-4444-4444-8444-444444444444",
    draftRevision: { kind: "saved", revision: "1" },
    runId: "55555555-5555-4555-8555-555555555555",
    startedAt: "2026-01-01T10:00:10.000Z",
    finishedAt: "2026-01-01T10:00:20.000Z",
    devices: [{ family: "multispeq", transport: "web-serial" }],
    stopReason: "cell_failed",
    stepsTruncated: false,
    steps: [
      ...start,
      {
        cellId: "double",
        kind: "macro",
        status: "failed",
        deviceIndex: 0,
        macro: {
          codeSource: "saved",
          id: macro.id,
          updatedAt: macro.updatedAt,
          codeHash: codeHash(macro),
        },
        error: {
          errorKind: "missing_input",
          message: "KeyError: 'light_value'",
          missingKey: "light_value",
          availableInputKeys: ["light"],
        },
      },
    ],
  };
  const success: RecordRunResult = {
    ...failure,
    runId: "66666666-6666-4666-8666-666666666666",
    startedAt: "2026-01-01T10:01:10.000Z",
    finishedAt: "2026-01-01T10:01:20.000Z",
    stopReason: "completed",
    steps: [
      ...start,
      {
        cellId: "double",
        kind: "macro",
        status: "ok",
        deviceIndex: 0,
        macro: { codeSource: "inline", id: macro.id, codeHash: codeHash(correctedMacro), ...trial },
        output: { doubled: 24 },
      },
      {
        cellId: "route",
        kind: "branch",
        status: "ok",
        branch: {
          pathId: "bright",
          matchedConditionIds: ["above-threshold"],
          usedDefault: false,
          nextCellId: "finish",
        },
      },
      { cellId: "finish", kind: "question", status: "skipped" },
    ],
  };
  return { protocol, macro, correctedMacro, draft, reading, failure, correction, trial, success };
}
