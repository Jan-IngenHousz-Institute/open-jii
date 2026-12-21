import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { contract } from "../../contract.ts";
import { agentWriteFixture } from "../../fixtures/agent-write.ts";
import { openAPIErrorStatuses } from "../../shared/openapi-status.ts";
import { zAgentWrite } from "./write.schema.ts";

function schemaOf(value: unknown) {
  if (!(value instanceof z.ZodType)) throw new Error("Missing Zod schema");
  return value;
}

const routes = contract.agentWrites;
const userId = randomUUID();
const { protocol, macro, draft, workbookId } = agentWriteFixture(userId);

describe("direct agent writes", () => {
  it("supports conditional edits without requiring a revision from older web clients", () => {
    for (const route of [
      contract.macros.updateMacro,
      contract.protocols.updateProtocol,
      contract.workbooks.updateWorkbook,
      contract.workbooks.publishWorkbookVersion,
    ]) {
      const schema = schemaOf(route["~orpc"].inputSchemas?.[0]);
      const id = macro.id;
      const publish = route === contract.workbooks.publishWorkbookVersion;
      const changes = publish ? { id } : { id, description: "" };
      expect(schema.parse(changes)).toEqual(changes);
      const edit = { ...changes, expectedRevision: "9007199254740993" };
      expect(schema.parse(edit)).toEqual(edit);
      for (const expectedRevision of ["0", "01", 1, macro.updatedAt]) {
        expect(schema.safeParse({ ...changes, expectedRevision }).success).toBe(false);
      }
      expect(route["~orpc"].errorMap.stale_source).toBeDefined();
      expect(openAPIErrorStatuses.stale_source).toBe(409);
    }
    const pin = { id: randomUUID(), versionId: randomUUID(), expectedVersionId: randomUUID() };
    expect(
      schemaOf(contract.experiments.setWorkbookVersion["~orpc"].inputSchemas?.[0]).parse(pin),
    ).toEqual(pin);
  });

  it.each([
    [contract.macros.updateMacro, { code: "" }],
    [contract.protocols.updateProtocol, { code: null }],
    [contract.workbooks.updateWorkbook, { cells: [] }],
  ] as const)("requires a declared edit beside the revision", (route, change) => {
    const schema = schemaOf(route["~orpc"].inputSchemas?.[0]);
    const id = macro.id;
    for (const extra of [{}, { expectedRevision: "1" }, { extra: true }, { name: undefined }]) {
      expect(schema.safeParse({ id, ...extra }).success).toBe(false);
    }
    const input = { id, ...change };
    expect(schema.parse(input)).toEqual(input);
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
      [contract.macros.updateMacro, { id: macro.id, description: "" }],
      [contract.protocols.updateProtocol, { id: protocol.id, description: "" }],
      [contract.workbooks.updateWorkbook, { id: workbookId, description: "" }],
      [contract.workbooks.publishWorkbookVersion, { id: workbookId }],
      [contract.experiments.setWorkbookVersion, { id: randomUUID(), versionId: randomUUID() }],
    ] as const) {
      const schema = schemaOf(route["~orpc"].inputSchemas?.[0]);
      expect(schema.safeParse(body).success).toBe(true);
      for (const extra of [
        { expectedRevision: "1" },
        { expectedVersionId: randomUUID() },
        { idempotencyKey: randomUUID() },
      ]) {
        if (!(schema instanceof z.ZodPipe) || !(schema.out instanceof z.ZodObject))
          throw new Error("Missing precondition guard");
        const shape = schema.out.shape;
        const supported = Object.keys(extra).every((key) => key in shape);
        expect(schema.safeParse({ ...body, ...extra }).success).toBe(supported);
      }
    }
  });

  it("names the app and researcher without including code in the activity feed", () => {
    const write = {
      id: randomUUID(),
      clientId: "test",
      clientName: "Test",
      userId,
      outcome: "succeeded",
      operation: "macros.updateMacro",
      createdAt: macro.updatedAt,
      requestId: randomUUID(),
    };
    expect(zAgentWrite.parse(write)).toEqual(write);
    expect(zAgentWrite.safeParse({ ...write, code: macro.code }).success).toBe(false);
    expect(schemaOf(routes.listAgentWrites["~orpc"].inputSchemas?.[0]).safeParse({}).success).toBe(
      false,
    );
  });
});
