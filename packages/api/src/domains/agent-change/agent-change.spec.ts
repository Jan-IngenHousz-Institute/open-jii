import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

import { contract } from "../../contract.ts";
import { agentChangeFixture } from "../../fixtures/agent-change.ts";
import { evaluateBranch } from "../../transforms/evaluate-branch.ts";
import { validateWorkbook } from "../../transforms/validate-workbook.ts";
import { zMacro } from "../macro/macro.schema.ts";
import { validateProtocolJson } from "../protocol/protocol-validator.ts";
import { zProtocol } from "../protocol/protocol.schema.ts";
import { zWorkbookCellArrayInput } from "../workbook/workbook-cells.schema.ts";
import {
  zAgentWorkbookDraft,
  zValidateProtocolJson,
  zValidateWorkbookDraft,
  zDraftValidation,
} from "./draft.schema.ts";
import { zCreateProposal, zProposalStatus, zReviewProposal } from "./proposal.schema.ts";
import {
  MAX_RUN_STEPS,
  MAX_STEP_OUTPUT_BYTES,
  zRecordRunResult,
  zRunResult,
  zRunStep,
} from "./run-result.schema.ts";

const routes = contract.agentChanges;
const ranBy = randomUUID();
const { protocol, macro, correctedMacro, draft, reading, failure, correction, trial, success } =
  agentChangeFixture(ranBy);
const expected = { id: failure.workbookId, revision: "1" };
const entities = { protocols: { [protocol.id]: protocol }, macros: { [macro.id]: macro } };

describe("private change proposals", () => {
  const request = {
    organizationId: macro.organizationId,
    visibility: "private",
    idempotencyKey: randomUUID(),
    change: { kind: "create_macro", name: macro.name, language: macro.language, code: macro.code },
  };
  const createWorkbook = { kind: "create_workbook", name: "Light", draft };
  const updateMacro = correction.change;
  const updateWorkbook = { kind: "update_workbook", expected, draft };

  it("supports new work, versioned copy sources and conditional updates", () => {
    const forkedFrom = { id: randomUUID(), revision: "1" };
    for (const change of [
      request.change,
      createWorkbook,
      updateMacro,
      updateWorkbook,
      { ...request.change, forkedFrom: draft.macros[0] },
      { ...createWorkbook, forkedFrom },
    ]) {
      expect(zCreateProposal.parse({ ...request, change }).change).toEqual(change);
    }
    for (const change of [updateMacro, updateWorkbook]) {
      expect(
        zCreateProposal.safeParse({ ...request, change: { ...change, expected: undefined } })
          .success,
      ).toBe(false);
    }
  });

  it("requires base64 containing valid UTF-8 for both macro operations", () => {
    for (const change of [request.change, updateMacro]) {
      const parseCode = (code: string) =>
        zCreateProposal.safeParse({
          ...request,
          change: { ...change, code },
        }).success;
      expect(parseCode(Buffer.from("# lumière").toString("base64"))).toBe(true);
      expect(parseCode(Buffer.from([0xff]).toString("base64"))).toBe(false);
      expect(parseCode("bad encoding")).toBe(false);
    }
  });

  it("checks monotonic revisions independently of exposed save times", () => {
    for (const change of [updateMacro, updateWorkbook]) {
      const expected = { ...change.expected, revision: "9007199254740993" };
      expect(
        zCreateProposal.safeParse({ ...request, change: { ...change, expected } }).success,
      ).toBe(true);
      for (const revision of [undefined, macro.updatedAt, 1, "0", "01"]) {
        expect(
          zCreateProposal.safeParse({
            ...request,
            change: { ...change, expected: { ...expected, revision } },
          }).success,
        ).toBe(false);
      }
    }
  });

  it("types each refusal for the approval and decline actions", () => {
    for (const decision of [routes.approveProposal, routes.declineProposal]) {
      expect(decision["~orpc"].errorMap).toMatchObject({
        expired: { status: 410 },
        declined: { status: 409 },
        replaced: { status: 409 },
        already_committed: { status: 409 },
        hash_mismatch: { status: 409 },
        access_lost: { status: 403 },
      });
    }
  });

  it("requires a key, destination and explicit private visibility, with no authority in the payload", () => {
    for (const overrides of [
      { organizationId: undefined },
      { visibility: undefined },
      { visibility: "public" },
      { idempotencyKey: "" },
      { approved: true },
      { autoApply: true },
      { grantId: randomUUID() },
      { change: { ...request.change, kind: "create_protocol" } },
      { change: { ...updateWorkbook, publish: true } },
    ]) {
      expect(zCreateProposal.safeParse({ ...request, ...overrides }).success).toBe(false);
    }
    const review = { proposalId: randomUUID(), payloadHash: "a".repeat(64) };
    expect(zReviewProposal.parse(review)).toEqual(review);
    expect(zReviewProposal.safeParse({ proposalId: review.proposalId }).success).toBe(false);
    expect(zReviewProposal.safeParse({ ...review, change: updateMacro }).success).toBe(false);
  });

  it("returns review details only while pending and original links only after commit", () => {
    const summary = {
      proposalId: randomUUID(),
      payloadHash: "a".repeat(64),
      visibility: "private",
      organizationId: macro.organizationId,
      originatingClient: "Test client",
      expiresAt: failure.finishedAt,
    };
    const base = `https://${randomUUID()}.invalid`;
    const receipt = {
      kind: "workbook",
      receiptId: randomUUID(),
      workbook: expected,
      url: `${base}/workbooks/${expected.id}`,
      macros: [{ macroId: macro.id, url: `${base}/macros/${macro.id}` }],
    };
    for (const state of [
      { status: "pending", reviewUrl: `${base}/review`, change: createWorkbook },
      { status: "declined" },
      { status: "expired" },
      { status: "replaced", replacedByProposalId: randomUUID() },
      { status: "committed", receipt },
      {
        status: "committed",
        receipt: {
          kind: "macro",
          receiptId: randomUUID(),
          macro: draft.macros[0],
          url: receipt.macros[0].url,
        },
      },
    ]) {
      expect(zProposalStatus.parse({ ...summary, ...state })).toEqual({ ...summary, ...state });
    }
    expect(zProposalStatus.safeParse({ ...summary, status: "committed" }).success).toBe(false);
    expect(zProposalStatus.safeParse({ ...summary, status: "expired", receipt }).success).toBe(
      false,
    );
  });

  it("keeps answers, outputs and branch state out of drafts and pins each reference once", () => {
    const [question, , , branch] = draft.cells;
    for (const extra of [
      { ...question, id: "another", name: "Other", answer: "1" },
      { ...branch, id: "another", evaluatedPathId: "bright" },
      { type: "output", id: "out", producedBy: "reading", data: reading },
      branch,
    ]) {
      expect(
        zAgentWorkbookDraft.safeParse({ ...draft, cells: [...draft.cells, extra] }).success,
      ).toBe(false);
    }
    for (const refs of [
      { protocols: [] },
      { macros: [] },
      { macros: [...draft.macros, ...draft.macros] },
    ]) {
      expect(zAgentWorkbookDraft.safeParse({ ...draft, ...refs }).success).toBe(false);
    }
  });
});

describe("connected workbook run", () => {
  it("only exposes report recording and reading for runs", () => {
    expect(
      Object.keys(routes)
        .filter((name) => /run|execute|replay/i.test(name))
        .sort(),
    ).toEqual(["getRunResult", "recordRunResult"]);
    expect(routes.getRunResult["~orpc"].outputSchema).toBe(zRunResult);
    expect(routes.recordRunResult["~orpc"].inputSchema).toBe(zRecordRunResult);
  });

  it("validates the saved protocol and current cells and locates a bad branch target", () => {
    expect(zProtocol.parse(protocol)).toEqual(protocol);
    const input = zValidateProtocolJson.parse({
      family: protocol.family,
      code: protocol.code,
    });
    expect(validateProtocolJson(input.code).success).toBe(true);
    const cells = zWorkbookCellArrayInput.parse(draft.cells);
    expect(validateWorkbook(cells, entities).ok).toBe(true);
    const branch = cells[3];
    if (branch.type !== "branch") throw new Error("Missing branch");
    branch.paths[0].gotoCellId = "missing";
    expect(zValidateWorkbookDraft.parse({ cells })).toEqual({ cells });
    const [issue] = validateWorkbook(cells, entities).issues;
    expect(issue).toMatchObject({ cellId: "route", code: "dangling-branch-goto" });
    expect(
      zDraftValidation.parse({
        ok: false,
        diagnostics: [
          {
            level: issue.level,
            code: issue.code,
            cellId: issue.cellId,
            field: "gotoCellId",
            path: ["cells", 3, "paths", 0, "gotoCellId"],
            message: "Choose an existing cell.",
          },
        ],
      }).diagnostics[0].field,
    ).toBe("gotoCellId");
  });

  it("tries the proposed code before approving the update to the same macro ID", () => {
    const proposal = { ...correction, idempotencyKey: randomUUID() };
    expect(zCreateProposal.parse(proposal)).toEqual(proposal);
    expect(failure.finishedAt < success.startedAt).toBe(true);
    expect(success.finishedAt < correctedMacro.updatedAt).toBe(true);
    expect(failure.steps[2]).toMatchObject({
      macro: { codeSource: "saved", updatedAt: macro.updatedAt },
    });
    expect(success.steps[2]).toMatchObject({ macro: { codeSource: "inline", ...trial } });
    expect(success.steps[2]).not.toHaveProperty("macro.updatedAt");
    expect(success.steps[1]).toMatchObject({
      protocol: {
        id: protocol.id,
        codeHash: createHash("sha256").update(JSON.stringify(protocol.code)).digest("hex"),
      },
    });
    expect(macro.id).toBe(correctedMacro.id);
    for (const [saved, report, key] of [
      [macro, failure, "light_value"],
      [correctedMacro, success, "light"],
    ] as const) {
      const code = Buffer.from(zMacro.parse(saved).code, "base64");
      expect(code.toString()).toContain(`json["${key}"]`);
      expect(zRecordRunResult.parse(report)).toEqual(report);
      expect(report.steps[2]).toMatchObject({
        macro: {
          id: macro.id,
          codeHash: createHash("sha256").update(code).digest("hex"),
        },
      });
    }
    expect(failure.steps[2].error).toMatchObject({
      errorKind: "missing_input",
      missingKey: "light_value",
      availableInputKeys: Object.keys(reading),
    });
    const branch = draft.cells[3];
    if (branch.type !== "branch") throw new Error("Missing branch");
    const path = evaluateBranch(branch, [
      ...draft.cells,
      {
        type: "output",
        id: "result",
        producedBy: "double",
        data: success.steps[2].output,
        isCollapsed: false,
      },
    ]);
    expect(success.steps[3]).toMatchObject({
      branch: { pathId: path?.id, nextCellId: path?.gotoCellId },
    });
    expect(success.steps.map((step) => step.cellId)).toEqual([
      "replicate",
      "reading",
      "double",
      "route",
      "finish",
    ]);
  });

  it("keeps the executed hash even for snapshots without a live timestamp", () => {
    const step = failure.steps[2];
    const { id, codeHash } = draft.macros[0];
    const snapshot = { ...step, macro: { codeSource: "snapshot", id, codeHash } };
    expect(zRunStep.parse(snapshot)).toEqual(snapshot);
    expect(zRunStep.safeParse({ ...snapshot, macro: { codeSource: "snapshot", id } }).success).toBe(
      false,
    );
    expect(
      zRunStep.safeParse({
        ...snapshot,
        macro: { ...snapshot.macro, codeHash: codeHash.toUpperCase() },
      }).success,
    ).toBe(false);
    expect(
      zRunStep.safeParse({ ...snapshot, error: { ...step.error, errorKind: "unknown" } }).success,
    ).toBe(false);
  });

  it("allows inline creates without IDs and requires a complete trial binding", () => {
    const step = success.steps[2];
    const { id, codeHash } = draft.macros[0];
    const inline = { codeSource: "inline", codeHash };
    for (const macro of [inline, { ...inline, ...trial }, { ...inline, id }]) {
      expect(zRunStep.parse({ ...step, macro })).toMatchObject({ macro });
    }
    const saved = { codeSource: "saved", id, codeHash, updatedAt: macro.updatedAt };
    for (const macro of [
      { ...inline, proposalId: trial.proposalId },
      { ...inline, payloadHash: trial.payloadHash },
      { ...inline, updatedAt: saved.updatedAt },
      { ...saved, updatedAt: undefined },
      { ...saved, codeSource: undefined },
      { ...saved, codeSource: "snapshot" },
      { ...saved, ...trial },
      { codeSource: "snapshot", codeHash },
    ]) {
      expect(zRunStep.safeParse({ ...step, macro }).success).toBe(false);
    }
  });

  it("records a missing script without inventing a revision", () => {
    const stopped = {
      kind: "macro",
      cellId: "double",
      status: "stopped",
      error: { errorKind: "invocation_failed", message: "Macro not found" },
    };
    expect(zRunStep.parse(stopped)).toEqual(stopped);
    const report = { ...failure, steps: [stopped], stopReason: "cell_stopped" };
    expect(zRecordRunResult.parse(report)).toEqual(report);
    expect(zRecordRunResult.safeParse({ ...report, stopReason: "completed" }).success).toBe(false);
    expect(zRecordRunResult.safeParse({ ...success, stopReason: "cell_stopped" }).success).toBe(
      false,
    );
  });

  it("separates the browser report from server attribution and private result reads", () => {
    const result = {
      report: success,
      ranBy,
      organizationId: macro.organizationId,
      visibility: "private",
      recordedAt: success.finishedAt,
      expiresAt: "2026-01-08T10:01:20.000Z",
    };
    expect(zRunResult.parse(result)).toEqual(result);
    expect(zRunResult.safeParse({ ...result, visibility: "public" }).success).toBe(false);
    for (const patch of [
      { ranBy },
      { devices: [] },
      { readings: { reading } },
      { steps: [{ ...success.steps[1], deviceIndex: 1 }] },
      { finishedAt: failure.finishedAt },
    ]) {
      expect(zRecordRunResult.safeParse({ ...success, ...patch }).success).toBe(false);
    }
    expect(zRunStep.safeParse({ ...failure.steps[2], error: undefined }).success).toBe(false);
    expect(zRunStep.safeParse({ ...success.steps[2], macro: undefined }).success).toBe(false);
    expect(zRunStep.safeParse({ ...success.steps[3], branch: undefined }).success).toBe(false);
  });

  it("rejects contradictory outcomes, impossible missing keys and reports that expire at receipt", () => {
    const failed = failure.steps[2];
    expect(zRunStep.safeParse({ ...failed, status: "ok" }).success).toBe(false);
    expect(
      zRunStep.safeParse({ ...failed, error: { ...failed.error, missingKey: "light" } }).success,
    ).toBe(false);
    expect(
      zRecordRunResult.safeParse({ ...failure, steps: failure.steps.slice(0, 2) }).success,
    ).toBe(false);
    expect(zRecordRunResult.safeParse({ ...failure, stopReason: "completed" }).success).toBe(false);
    expect(
      zRunResult.safeParse({
        report: failure,
        ranBy,
        organizationId: macro.organizationId,
        visibility: "private",
        recordedAt: failure.finishedAt,
        expiresAt: failure.finishedAt,
      }).success,
    ).toBe(false);
    expect(zRunStep.safeParse({ ...failure.steps[1], protocol: undefined }).success).toBe(false);
  });

  it("binds unsaved workbook trials to the base revision, cell digest and proposal", () => {
    const proposal = { proposalId: randomUUID(), payloadHash: "a".repeat(64) };
    const draftRevision = {
      kind: "unsaved",
      baseRevision: expected.revision,
      cellsHash: "b".repeat(64),
      proposal,
    };
    expect(zRecordRunResult.parse({ ...failure, draftRevision }).draftRevision).toEqual(
      draftRevision,
    );
    expect(
      zRecordRunResult.safeParse({
        ...failure,
        draftRevision: { ...draftRevision, cellsHash: undefined },
      }).success,
    ).toBe(false);
    const pending = {
      ...proposal,
      status: "pending",
      visibility: "private",
      organizationId: macro.organizationId,
      originatingClient: "Test client",
      expiresAt: success.finishedAt,
      reviewUrl: `https://${randomUUID()}.invalid/review`,
      change: { kind: "update_workbook", expected, draft },
      triedInRun: {
        workbookId: failure.workbookId,
        runId: failure.runId,
        payloadHash: proposal.payloadHash,
      },
    };
    expect(zProposalStatus.parse(pending)).toEqual(pending);
    expect(zProposalStatus.safeParse({ ...pending, payloadHash: "c".repeat(64) }).success).toBe(
      false,
    );
  });

  it("bounds UTF-8 output, step count and total report size independently", () => {
    const step = {
      ...success.steps[1],
      output: "é".repeat(MAX_STEP_OUTPUT_BYTES / 2 - 1),
      outputTruncated: true,
    };
    expect(zRunStep.parse(step)).toEqual(step);
    expect(zRunStep.safeParse({ ...step, output: step.output + "é" }).success).toBe(false);
    expect(
      zRecordRunResult.safeParse({
        ...success,
        steps: Array(MAX_RUN_STEPS + 1).fill(success.steps[1]),
      }).success,
    ).toBe(false);
    expect(zRecordRunResult.safeParse({ ...success, steps: Array(64).fill(step) }).success).toBe(
      false,
    );
  });
});
