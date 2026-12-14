import { faker } from "@faker-js/faker";

import { assertSuccess } from "../../../common/utils/fp-utils";
import { TestHarness } from "../../../test/test-harness";
import { WorkbookVersionRepository } from "../../../workbooks/core/repositories/workbook-version.repository";
import { macroSnapshotKey, MacroSnapshotRepository } from "./macro-snapshot.repository";

describe("MacroSnapshotRepository", () => {
  const testApp = TestHarness.App;
  let repository: MacroSnapshotRepository;
  let workbookVersionRepository: WorkbookVersionRepository;
  let userId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({});
    repository = testApp.module.get(MacroSnapshotRepository);
    workbookVersionRepository = testApp.module.get(WorkbookVersionRepository);
  });

  afterEach(() => testApp.afterEach());
  afterAll(async () => testApp.teardown());

  it("returns an empty map without querying versions", async () => {
    const result = await repository.findScriptsByVersionIds([]);
    assertSuccess(result);
    expect(result.value.size).toBe(0);
  });

  it.each(["original", "upper", "mixed"])(
    "resolves immutable snapshots with %s cell UUIDs",
    async (format) => {
      const macroId = faker.string.uuid();
      const workbook = await testApp.createWorkbook({
        name: "Snapshot workbook",
        createdBy: userId,
      });
      const versionResult = await workbookVersionRepository.create({
        workbookId: workbook.id,
        version: 1,
        cells: [
          {
            id: "macro-cell",
            type: "macro",
            isCollapsed: false,
            payload: {
              macroId: format === "original" ? macroId : macroId.toUpperCase(),
              language: "python",
              name: "Pinned analysis",
            },
          },
        ],
        metadata: {},
        entitySnapshots: {
          protocols: {},
          macros: {
            [format === "mixed" ? macroId.slice(0, 8).toUpperCase() + macroId.slice(8) : macroId]: {
              code: "cGlubmVkLWNvZGU=",
            },
          },
        },
        createdBy: userId,
      });
      assertSuccess(versionResult);

      const result = await repository.findScriptsByVersionIds([versionResult.value.id]);

      assertSuccess(result);
      expect(result.value.get(macroSnapshotKey(versionResult.value.id, macroId))).toEqual({
        id: macroId,
        name: "Pinned analysis",
        language: "python",
        code: "cGlubmVkLWNvZGU=",
      });
    },
  );

  it("prefers the snapshot language over a stale cell payload language", async () => {
    const macroId = faker.string.uuid();
    const workbook = await testApp.createWorkbook({
      name: "Stale cell workbook",
      createdBy: userId,
    });
    const versionResult = await workbookVersionRepository.create({
      workbookId: workbook.id,
      version: 1,
      cells: [
        {
          id: "macro-cell",
          type: "macro",
          isCollapsed: false,
          payload: { macroId, language: "javascript", name: "Analysis" },
        },
      ],
      metadata: {},
      entitySnapshots: {
        protocols: {},
        macros: { [macroId]: { code: "cGlubmVkLWNvZGU=", language: "python" } },
      },
      createdBy: userId,
    });
    assertSuccess(versionResult);

    const result = await repository.findScriptsByVersionIds([versionResult.value.id]);

    assertSuccess(result);
    expect(result.value.get(macroSnapshotKey(versionResult.value.id, macroId))?.language).toBe(
      "python",
    );
  });

  it("does not invent a script when a referenced snapshot is missing", async () => {
    const macroId = faker.string.uuid();
    const workbook = await testApp.createWorkbook({ name: "Old workbook", createdBy: userId });
    const versionResult = await workbookVersionRepository.create({
      workbookId: workbook.id,
      version: 1,
      cells: [
        {
          id: "macro-cell",
          type: "macro",
          isCollapsed: false,
          payload: { macroId, language: "javascript" },
        },
      ],
      metadata: {},
      entitySnapshots: { protocols: {}, macros: {} },
      createdBy: userId,
    });
    assertSuccess(versionResult);

    const result = await repository.findScriptsByVersionIds([versionResult.value.id]);

    assertSuccess(result);
    expect(result.value.size).toBe(0);
  });
});
