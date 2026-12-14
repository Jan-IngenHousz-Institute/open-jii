import { contract } from "@repo/api/contract";
import {
  zDraftValidation,
  MAX_DRAFT_DIAGNOSTICS,
  MAX_DIAGNOSTIC_LABEL,
} from "@repo/api/domains/agent-change/draft.schema";
import { agentChangeFixture } from "@repo/api/fixtures/agent-change";
import { workbooks } from "@repo/database";

import { TestHarness } from "./test-harness";

describe("draft validation routes", () => {
  const app = TestHarness.App;
  const protocolPath = app.resolveOrpcPath(contract.protocols.validateProtocolJson);
  const workbookPath = app.resolveOrpcPath(contract.workbooks.validateWorkbookDraft);
  let userId: string;

  beforeAll(async () => {
    await app.setup({ useProductionBodyParser: true });
  });

  beforeEach(async () => {
    await app.beforeEach();
    userId = await app.createTestUser();
  });

  afterEach(() => app.afterEach());
  afterAll(async () => app.teardown());

  async function check(path: string, input: Record<string, unknown>) {
    const response = await app.post(path).withAuth(userId).send(input).expect(200);
    return zDraftValidation.parse(response.body);
  }

  const workbook = (cells: unknown[]) => check(workbookPath, { cells });
  const protocol = (code: unknown, family = "multispeq") => check(protocolPath, { family, code });

  it("requires a session for both checks", async () => {
    await app.post(protocolPath).withoutAuth().send({ family: "multispeq", code: [] }).expect(401);
    await app.post(workbookPath).withoutAuth().send({ cells: [] }).expect(401);
  });

  it("rejects malformed envelopes before inspecting draft content", async () => {
    await app.post(workbookPath).withAuth(userId).send({ cells: {} }).expect(400);
    await app
      .post(workbookPath)
      .withAuth(userId)
      .send({ cells: [], workbookId: "ignored" })
      .expect(400);
  });

  it("checks MultispeQ fields and refuses to certify another family", async () => {
    const { code } = agentChangeFixture(userId).protocol;
    expect(await protocol(code)).toEqual({ ok: true, diagnostics: [] });
    expect(await protocol(code, "ambit")).toMatchObject({
      ok: false,
      diagnostics: [
        {
          level: "error",
          code: "unsupported-family",
          path: ["family"],
          message: "openJII checks only MultispeQ protocols here; this protocol was not checked.",
        },
      ],
    });
    expect(await protocol([{ _protocol_set_: [{ averages: 0, typo: true }] }])).toMatchObject({
      ok: false,
      diagnostics: [
        {
          code: "too_small",
          field: "averages",
          message: "Use a number greater than 0.",
          path: ["code", 0, "_protocol_set_", 0, "averages"],
        },
        {
          code: "unrecognized_keys",
          level: "warning",
          field: "typo",
          path: ["code", 0, "_protocol_set_", 0, "typo"],
        },
      ],
    });
  });

  it("distinguishes invalid arguments from an unsupported family", async () => {
    for (const args of [
      { family: "mobile", code: [] },
      { family: "unknown", code: [] },
      { family: "multispeq" },
    ]) {
      await app.post(protocolPath).withAuth(userId).send(args).expect(400);
    }
  });

  it("warns about firmware fields and keeps later errors visible", async () => {
    const extra = { firmware_option: 1 };
    expect(await protocol([extra])).toMatchObject({
      ok: true,
      diagnostics: [
        {
          code: "unrecognized_keys",
          level: "warning",
          path: ["code", 0, "firmware_option"],
          message:
            "openJII does not know this field. Check it against the firmware reference before removing it.",
        },
      ],
    });
    const combined = await protocol([...Array.from({ length: 25 }, () => extra), { averages: 0 }]);
    expect(combined.ok).toBe(false);
    expect(combined.diagnostics[0]).toMatchObject({
      level: "error",
      path: ["code", 25, "averages"],
    });
    expect(combined.diagnostics.at(-1)?.code).toBe("diagnostics-truncated");
  });

  it("locates a broken branch, accepts the repair and saves nothing", async () => {
    const { cells } = agentChangeFixture(userId).draft;
    const branch = cells[3];
    if (branch.type !== "branch") throw new Error("Missing branch");
    const route = branch.paths[0];
    const draft = [cells[0], branch, cells[5]];
    route.gotoCellId = "deleted";
    const invalid = await workbook(draft);
    expect(invalid).toMatchObject({
      ok: false,
      diagnostics: [
        {
          code: "dangling-branch-source",
          level: "error",
          cellId: "route",
          field: "sourceCellId",
          path: ["cells", 1, "paths", 0, "conditions", 0, "sourceCellId"],
        },
        {
          code: "dangling-branch-goto",
          level: "error",
          cellId: "route",
          field: "gotoCellId",
          path: ["cells", 1, "paths", 0, "gotoCellId"],
        },
      ],
    });
    expect(invalid.diagnostics[1].message).toContain("existing cell ID");
    route.conditions[0].sourceCellId = "replicate";
    route.gotoCellId = "finish";
    expect(await workbook(draft)).toEqual({ ok: true, diagnostics: [] });
    expect(await app.database.select().from(workbooks)).toEqual([]);
  });

  it("reports each broken branch field and a removed default path in one pass", async () => {
    const branch = agentChangeFixture(userId).draft.cells[3];
    if (branch.type !== "branch") throw new Error("Missing branch");
    branch.paths.push({ ...branch.paths[0], id: "another" });
    branch.defaultPathId = "deleted";
    const result = await workbook([branch]);
    expect(result.ok).toBe(false);
    expect(result.diagnostics.map(({ path }) => path)).toEqual([
      ["cells", 0, "paths", 0, "conditions", 0, "sourceCellId"],
      ["cells", 0, "paths", 0, "gotoCellId"],
      ["cells", 0, "paths", 1, "conditions", 0, "sourceCellId"],
      ["cells", 0, "paths", 1, "gotoCellId"],
      ["cells", 0, "defaultPathId"],
    ]);
    const { cells } = agentChangeFixture(userId).draft;
    const validTargets = [{ ...cells[0], id: "double" }, branch, cells[5]];
    expect(await workbook(validTargets)).toMatchObject({
      ok: true,
      diagnostics: [
        {
          level: "warning",
          code: "dangling-branch-default",
          cellId: "route",
          field: "defaultPathId",
        },
      ],
    });
    branch.defaultPathId = "another";
    expect(await workbook(validTargets)).toEqual({ ok: true, diagnostics: [] });
  });

  it("checks raw IDs, run data and question names alongside malformed cell content", async () => {
    const result = await workbook([
      { id: "first", type: "unknown" },
      { id: "first", type: "question", name: "Plot number", answer: "1" },
      {
        id: "next",
        type: "question",
        name: "plot_NUMBER",
        question: { kind: "number", text: "Plot?" },
      },
    ]);
    expect(result.diagnostics).toMatchObject([
      { path: ["cells", 0, "type"], code: "invalid_union" },
      { path: ["cells", 1, "question"], code: "invalid_type" },
      { path: ["cells", 1, "id"], code: "duplicate-cell-id" },
      { path: ["cells", 1, "answer"], code: "run-data" },
      { path: ["cells", 2, "name"], code: "duplicate-question-name" },
    ]);
    expect(result.diagnostics[0].message).toContain("'protocol'");
    expect(result.diagnostics[0].message).toContain("'markdown'");
  });

  it("returns field errors for malformed cells, duplicate IDs and run data", async () => {
    const { cells } = agentChangeFixture(userId).draft;
    expect(await workbook([{ ...cells[1], payload: { version: 1 } }])).toMatchObject({
      ok: false,
      diagnostics: [
        { cellId: "reading", field: "protocolId", path: ["cells", 0, "payload", "protocolId"] },
      ],
    });
    expect(
      await workbook([
        { ...cells[0], answer: "1" },
        { ...cells[5], id: cells[0].id },
      ]),
    ).toMatchObject({
      ok: false,
      diagnostics: [
        { code: "run-data", path: ["cells", 0, "answer"] },
        { code: "duplicate-cell-id", path: ["cells", 1, "id"] },
      ],
    });
    expect(await workbook([])).toMatchObject({ ok: false, diagnostics: [{ path: ["cells"] }] });
  });

  it("checks access to saved references and keeps input warnings nonblocking", async () => {
    const owner = await app.createTestUser();
    const hidden = { createdBy: owner, visibility: "private", name: "Hidden reference" } as const;
    const measurement = await app.createProtocol(hidden);
    const script = await app.createMacro(hidden);
    const reading = (protocolId: string) => ({
      id: "p",
      type: "protocol",
      payload: { protocolId, version: 1 },
    });
    const macro = (macroId: string) => ({
      id: "m",
      type: "macro",
      payload: { macroId, language: "python" },
    });
    const inaccessible = await workbook([reading(measurement.id), macro(script.id)]);
    expect(inaccessible).toMatchObject({
      ok: false,
      diagnostics: [
        { code: "missing-protocol", path: ["cells", 0, "payload", "protocolId"] },
        { code: "missing-macro", path: ["cells", 1, "payload", "macroId"] },
      ],
    });
    expect(await workbook([reading(crypto.randomUUID()), macro(crypto.randomUUID())])).toEqual(
      inaccessible,
    );

    const saved = await app.createMacro({ ...hidden, name: "My macro", createdBy: userId });
    const visible = await app.createProtocol({
      ...hidden,
      name: "Public protocol",
      visibility: "public",
    });
    const step = macro(saved.id);
    expect(await workbook([step])).toMatchObject({
      ok: true,
      diagnostics: [{ level: "warning", code: "macro-without-input", cellId: "m" }],
    });
    expect(await workbook([reading(visible.id.toUpperCase()), step])).toEqual({
      ok: true,
      diagnostics: [],
    });
    expect(
      await workbook([
        { id: "c", type: "command", payload: { format: "string", content: "read" } },
        step,
      ]),
    ).toEqual({ ok: true, diagnostics: [] });
  });

  it("rechecks a shared protocol on each draft check", async () => {
    const owner = await app.createTestUser();
    const shared = await app.createProtocol({
      name: "Shared",
      createdBy: owner,
      visibility: "private",
    });
    const mine = await app.createProtocol({ name: "Local", createdBy: userId, family: "ambyte" });
    const grant = await app.addResourceGrant({
      resourceType: "protocol",
      resourceId: shared.id,
      role: "viewer",
      granteeType: "user",
      granteeId: userId,
      createdBy: owner,
    });
    const cells = [shared, mine].map(({ id }, index) => ({
      type: "protocol",
      id: String(index),
      payload: { protocolId: id, version: 1 },
    }));
    expect(await workbook(cells)).toMatchObject({
      ok: true,
      diagnostics: [{ level: "warning", code: "mixed-sensor-families" }],
    });
    await app.removeResourceGrant(grant.id);
    expect(await workbook(cells)).toMatchObject({
      ok: false,
      diagnostics: [{ level: "error", code: "missing-protocol", cellId: "0" }],
    });
  });

  it("returns one diagnostic for oversized inputs before checking their contents", async () => {
    const wide = Array<null>(2_001).fill(null);
    const many = Array.from({ length: 32 }, () => Array<null>(1000).fill(null));
    let nested: unknown = null;
    for (let depth = 0; depth < 64; depth++) nested = [nested];
    const references = Array.from({ length: 501 }, (_, i) => ({
      id: String(i),
      type: "protocol",
      payload: { protocolId: crypto.randomUUID(), version: 1 },
    }));

    for (const [result, limit] of [
      [await workbook(wide), "2000 cells"],
      [await protocol(wide), "2000 items per array"],
      [await protocol([{ _protocol_set_: wide }]), "2000 protocol sets"],
      [await workbook([nested]), "64 levels"],
      [await protocol([nested]), "64 levels"],
      [await workbook(many), "32000 JSON values"],
      [await protocol(many), "32000 JSON values"],
      [await workbook(references), "500 distinct"],
    ] as const) {
      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ level: "error", code: "draft-too-large" }],
      });
      expect(result.diagnostics[0].message).toContain(limit);
    }
  });

  it("bounds diagnostics even for large field names and cell IDs", async () => {
    const long = "x".repeat(10_000);
    const result = await protocol(Array.from({ length: 30 }, () => ({ [long]: 1 })));
    expect(result.ok).toBe(true);
    expect(result.diagnostics).toHaveLength(MAX_DRAFT_DIAGNOSTICS);
    expect(result.diagnostics.at(-1)?.code).toBe("diagnostics-truncated");
    expect(JSON.stringify(result)).not.toContain(long);
    const invalid = await workbook([{ id: long, type: "markdown", content: 3 }]);
    expect(invalid.diagnostics[0].path).toEqual(["cells", 0, "content"]);
    expect(invalid.diagnostics[0].cellId).toHaveLength(MAX_DIAGNOSTIC_LABEL);
  });
});
