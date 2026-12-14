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
import { zValidateProtocolJson, zValidateWorkbookDraft, zDraftValidation } from "./draft.schema.ts";
import {
  MAX_RUN_STEPS,
  MAX_STEP_OUTPUT_BYTES,
  zRecordRunResult,
  zStoredRunReport,
  zRunResult,
  zRunStep,
} from "./run-result.schema.ts";
import { zAgentWrite } from "./write.schema.ts";

const routes = contract.agentChanges;
const ranBy = randomUUID();
const { protocol, macro, correctedMacro, draft, reading, failure, stopped, correction, success } =
  agentChangeFixture(ranBy);
const expected = { id: failure.workbookId, revision: "1" };
const entities = { protocols: { [protocol.id]: protocol }, macros: { [macro.id]: macro } };

describe("direct agent writes", () => {
  it("supports conditional edits without requiring a revision from older web clients", () => {
    for (const route of [
      contract.macros.updateMacro,
      contract.protocols.updateProtocol,
      contract.workbooks.updateWorkbook,
      contract.workbooks.publishWorkbookVersion,
    ]) {
      const schema = route["~orpc"].inputSchema;
      if (!schema) throw new Error("Missing update schema");
      expect(schema.safeParse({ id: macro.id }).success).toBe(true);
      expect(schema.safeParse({ id: macro.id, expectedRevision: "9007199254740993" }).success).toBe(
        true,
      );
      for (const expectedRevision of ["0", "01", 1, macro.updatedAt]) {
        expect(schema.safeParse({ id: macro.id, expectedRevision }).success).toBe(false);
      }
      expect(route["~orpc"].errorMap.stale_source.status).toBe(409);
    }
    const pin = { id: randomUUID(), versionId: randomUUID(), expectedVersionId: randomUUID() };
    expect(contract.experiments.setWorkbookVersion["~orpc"].inputSchema?.parse(pin)).toEqual(pin);
  });

  it("rejects unsupported REST preconditions before a write reaches the handler", () => {
    for (const [route, body] of [
      [
        contract.macros.createMacro,
        { name: macro.name, language: macro.language, code: macro.code },
      ],
      [
        contract.protocols.createProtocol,
        { name: protocol.name, family: protocol.family, code: protocol.code },
      ],
      [contract.workbooks.createWorkbook, { name: "Light", cells: draft.cells }],
      [contract.macros.updateMacro, { id: macro.id }],
      [contract.protocols.updateProtocol, { id: protocol.id }],
      [contract.workbooks.updateWorkbook, { id: failure.workbookId }],
      [contract.workbooks.publishWorkbookVersion, { id: failure.workbookId }],
      [contract.experiments.setWorkbookVersion, { id: randomUUID(), versionId: randomUUID() }],
    ] as const) {
      const schema = route["~orpc"].inputSchema;
      if (!schema) throw new Error("Missing contract input");
      expect(schema.safeParse(body).success).toBe(true);
      for (const extra of [
        { expectedRevision: "1" },
        { expectedVersionId: randomUUID() },
        { idempotencyKey: randomUUID() },
      ]) {
        const supported = Object.keys(extra).every((key) => key in schema.out.shape);
        expect(schema.safeParse({ ...body, ...extra }).success).toBe(supported);
      }
    }
  });

  it("names the app and researcher without including code in the activity feed", () => {
    const write = {
      id: randomUUID(),
      clientId: "test",
      clientName: "Test",
      userId: ranBy,
      outcome: "succeeded",
      operation: "macros.updateMacro",
      targetKind: "macro",
      targetId: macro.id,
      beforeRevision: "1",
      afterRevision: "2",
      createdAt: correctedMacro.updatedAt,
      requestId: randomUUID(),
    };
    expect(zAgentWrite.parse(write)).toEqual(write);
    expect(zAgentWrite.safeParse({ ...write, code: macro.code }).success).toBe(false);
    expect(routes.listAgentWrites["~orpc"].inputSchema?.safeParse({}).success).toBe(false);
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

  it("runs unsaved code before updating the same macro ID", () => {
    expect(correction).toEqual({ id: macro.id, expectedRevision: "1", code: correctedMacro.code });
    expect(failure.finishedAt < success.startedAt).toBe(true);
    expect(success.finishedAt < correctedMacro.updatedAt).toBe(true);
    expect(failure.steps[2]).toMatchObject({
      macro: { codeSource: "saved", updatedAt: macro.updatedAt },
    });
    expect(success.steps[2]).toMatchObject({ macro: { codeSource: "inline" } });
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
    const id = macro.id;
    const codeHash = createHash("sha256").update(macro.code, "base64").digest("hex");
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

  it("keeps the saved macro ID for inline runs and rejects conflicting provenance", () => {
    const step = success.steps[2];
    const id = macro.id;
    const codeHash = createHash("sha256").update(macro.code, "base64").digest("hex");
    const inline = { codeSource: "inline", codeHash };
    expect(zRunStep.parse({ ...step, macro: { ...inline, id } })).toMatchObject({ macro: { id } });
    expect(zRunStep.safeParse({ ...step, macro: inline }).success).toBe(false);
    const saved = { codeSource: "saved", id, codeHash, updatedAt: macro.updatedAt };
    for (const macro of [
      { ...inline, updatedAt: saved.updatedAt },
      { ...saved, updatedAt: undefined },
      { ...saved, codeSource: undefined },
      { ...saved, codeSource: "snapshot" },
      { codeSource: "snapshot", codeHash },
    ]) {
      expect(zRunStep.safeParse({ ...step, macro }).success).toBe(false);
    }
  });

  it("matches the editor when one device succeeds and a sibling fails", () => {
    const failed = failure.steps[2];
    const ok = { ...failed, status: "ok", error: undefined, deviceIndex: 1 };
    const devices = [...failure.devices, ...failure.devices];
    for (const steps of [
      [ok, failed],
      [failed, ok],
    ]) {
      const report = { ...success, devices, steps };
      expect(zStoredRunReport.parse(report)).toMatchObject({ steps });
      expect(zStoredRunReport.safeParse({ ...report, stopReason: "cell_failed" }).success).toBe(
        false,
      );
    }
    const allFailed = { ...failure, devices, steps: [failed, { ...failed, deviceIndex: 1 }] };
    expect(zStoredRunReport.parse(allFailed)).toEqual(allFailed);
    expect(zStoredRunReport.safeParse({ ...allFailed, stopReason: "completed" }).success).toBe(
      false,
    );
    for (const steps of [
      [ok, failed, failed],
      [failed, success.steps[3], ok],
    ]) {
      expect(zStoredRunReport.safeParse({ ...success, devices, steps }).success).toBe(false);
    }
  });

  it("rejects a second visit after a terminal cell", () => {
    const failed = failure.steps[2];
    for (const next of [
      failed,
      success.steps[3],
      { ...success.steps[1], cellId: failed.cellId, deviceIndex: 1 },
    ]) {
      const report = {
        ...failure,
        devices: [...failure.devices, ...failure.devices],
        steps: [failed, next],
      };
      expect(zRecordRunResult.safeParse(report).success).toBe(false);
    }
    expect(
      zRecordRunResult.safeParse({ ...stopped, steps: [...stopped.steps, success.steps[3]] })
        .success,
    ).toBe(false);
  });

  it("allows stopping before a device receives the command or protocol", () => {
    expect(zStoredRunReport.parse(stopped)).toEqual(stopped);
    for (const kind of ["command", "protocol"]) {
      const step = { cellId: "reading", kind, status: "stopped" };
      expect(zRunStep.parse(step)).toEqual(step);
      expect(zRunStep.safeParse({ ...step, status: "ok" }).success).toBe(false);
    }
    expect(
      zRunStep.safeParse({ kind: "protocol", status: "ok", cellId: "reading", deviceIndex: 0 })
        .success,
    ).toBe(false);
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

  it("identifies unsaved workbook cells by base revision and digest", () => {
    const draftRevision = {
      kind: "unsaved",
      baseRevision: expected.revision,
      cellsHash: "b".repeat(64),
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
  });

  it("bounds UTF-8 output, step count and total report size independently", () => {
    const step = {
      ...success.steps[1],
      output: "é".repeat(MAX_STEP_OUTPUT_BYTES / 2 - 1),
      outputTruncated: true,
    };
    const report = { ...success, steps: [step] };
    expect(zStoredRunReport.parse(report)).toEqual(report);
    for (const steps of [
      [{ ...step, output: step.output + "é" }],
      Array(MAX_RUN_STEPS + 1).fill(success.steps[1]),
      Array(64).fill(step),
    ]) {
      const large = { ...success, steps };
      expect(zRecordRunResult.safeParse(large).success).toBe(true);
      expect(zStoredRunReport.safeParse(large).success).toBe(false);
    }
  });
});
