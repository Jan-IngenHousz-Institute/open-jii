import type { SearchResult, SearchResultType } from "@repo/api/domains/search/search.schema";
import {
  calibrationDefinitions,
  eq,
  experiments,
  experimentDashboards,
  experimentVisualizations,
  macros,
  organizationMembers,
  protocols,
  workbooks,
} from "@repo/database";

import { AppError, assertSuccess } from "../../../../common/utils/fp-utils";
import { experimentChildListing } from "../../../../experiments/core/repositories/experiment-search-scope";
import { ExperimentRepository } from "../../../../experiments/core/repositories/experiment.repository";
import { IotCalibrationDefinitionRepository } from "../../../../iot/core/repositories/iot-calibration-definition.repository";
import { IotDeviceRepository } from "../../../../iot/core/repositories/iot-device.repository";
import { MacroRepository } from "../../../../macros/core/repositories/macro.repository";
import { OrganizationRepository } from "../../../../organizations/core/repositories/organization.repository";
import { ProtocolRepository } from "../../../../protocols/core/repositories/protocol.repository";
import { TestHarness } from "../../../../test/test-harness";
import { WorkbookRepository } from "../../../../workbooks/core/repositories/workbook.repository";
import { GlobalSearchRepository } from "../../../core/repositories/global-search.repository";
import { GlobalSearchUseCase } from "./global-search";

describe("GlobalSearchUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: GlobalSearchUseCase;
  let userId: string;
  let otherUserId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({});
    otherUserId = await testApp.createTestUser({});
    useCase = testApp.module.get(GlobalSearchUseCase);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  async function seedSearchableResources() {
    const { experiment } = await testApp.createExperiment({
      name: "Photosynthesis trial",
      userId,
      visibility: "public",
    });
    await testApp.createProtocol({ name: "Photosynthesis protocol", createdBy: userId });
    await testApp.createMacro({ name: "Photosynthesis macro", createdBy: userId });
    await testApp.createWorkbook({ name: "Photosynthesis workbook", createdBy: userId });
    await testApp.createCalibrationDefinition({
      name: "Photosynthesis bench calibration",
      createdBy: userId,
    });
    await testApp.createOrganization("Photosynthesis Lab", { visibility: "public" });
    await testApp.createIotDevice({
      createdBy: userId,
      name: "Photosynthesis sensor",
      deviceType: "multispeq",
    });

    await testApp.database.insert(experimentDashboards).values({
      experimentId: experiment.id,
      name: `Photosynthesis dashboard ${crypto.randomUUID()}`,
      createdBy: userId,
    });
    await testApp.database.insert(experimentVisualizations).values({
      experimentId: experiment.id,
      name: `Photosynthesis chart ${crypto.randomUUID()}`,
      createdBy: userId,
      chartFamily: "basic",
      chartType: "bar",
      config: {},
      dataConfig: {},
    });

    return experiment;
  }

  it("returns ranked matches across every searchable resource", async () => {
    const experiment = await seedSearchableResources();
    const result = await useCase.execute(userId, "photosynthesis", 20, true);

    assertSuccess(result);
    const types = result.value.results.map((r) => r.type);
    expect(types).toContain("experiment");
    expect(types).toContain("protocol");
    expect(types).toContain("macro");
    expect(types).toContain("workbook");
    expect(types).toContain("calibration_definition");
    expect(types).toContain("organization");
    expect(types).toContain("device");
    expect(types).toContain("dashboard");
    expect(types).toContain("visualization");
    for (const row of result.value.results) {
      if (row.type === "dashboard" || row.type === "visualization") {
        expect(row.parent).toEqual({
          type: "experiment",
          id: experiment.id,
          title: experiment.name,
        });
        expect(row.meta).toBeNull();
        expect(row).not.toHaveProperty("score");
      } else {
        expect(row.parent).toBeNull();
      }
    }
    // A definition is browsed by family, so that is the label it carries.
    const calibration = result.value.results.find((r) => r.type === "calibration_definition");
    expect(calibration?.title).toBe("Photosynthesis bench calibration");
    expect(calibration?.meta).toBe("minipar");
    // The workbook result carries no type-specific meta label (like experiments).
    const workbook = result.value.results.find((r) => r.type === "workbook");
    expect(workbook?.title).toBe("Photosynthesis workbook");
    expect(workbook?.meta).toBeNull();
    // An organization that never set a type has no label either.
    const organization = result.value.results.find((r) => r.type === "organization");
    expect(organization?.title).toBe("Photosynthesis Lab");
    expect(organization?.meta).toBeNull();
  });

  it.each([
    { name: "Field sensor", title: "Field sensor", subtitle: "MSQ-20431" },
    { name: null, title: "MSQ-20431", subtitle: null },
  ])(
    "returns the device's family and serial fallback for name $name",
    async ({ name, title, subtitle }) => {
      const device = await testApp.createIotDevice({
        createdBy: userId,
        serialNumber: "MSQ-20431",
        name,
        deviceType: "multispeq",
      });

      const result = await useCase.execute(userId, "MSQ-20431", 8, false);

      assertSuccess(result);
      expect(result.value.results).toEqual([
        { type: "device", id: device.id, title, subtitle, meta: "multispeq", parent: null },
      ]);
    },
  );

  it("propagates a database failure", async () => {
    const error = AppError.repositoryError("Search failed");
    vi.spyOn(testApp.database.$client, "unsafe").mockImplementationOnce(() => {
      throw error;
    });

    const result = await useCase.execute(userId, "canopy", 20, true);

    expect(result.isFailure()).toBe(true);
    if (result.isFailure()) {
      expect(result.error).toMatchObject({ code: error.code, statusCode: error.statusCode });
    }
  });

  it.each([true, false])(
    "sends one Postgres statement with calibration included = %s",
    async (includeCalibrations) => {
      await testApp.createProtocol({ name: "Photosynthesis protocol", createdBy: userId });
      await testApp.createCalibrationDefinition({
        name: "Photosynthesis bench calibration",
        createdBy: userId,
      });
      const driver = vi.spyOn(testApp.database.$client, "unsafe");

      const result = await useCase.execute(userId, "photosynthesis", 20, includeCalibrations);

      assertSuccess(result);
      expect(driver).toHaveBeenCalledTimes(1);
      const [statement, parameters] = driver.mock.calls[0];
      const branches = statement.split("union all");
      expect(branches).toHaveLength(includeCalibrations ? 9 : 8);
      for (const branch of branches) {
        const limitParameter = [...branch.matchAll(/\blimit \$(\d+)/g)].at(-1)?.[1];
        expect(parameters?.[Number(limitParameter) - 1]).toBe(20);
      }
      expect(statement.includes('"calibration_definitions"')).toBe(includeCalibrations);
      const types = result.value.results.map((r) => r.type);
      expect(types).toContain("protocol");
      expect(types.includes("calibration_definition")).toBe(includeCalibrations);
    },
  );

  it("applies exclusions and the flag before building the requested branches", async () => {
    await seedSearchableResources();
    const protocol = vi.spyOn(testApp.module.get(ProtocolRepository), "listing");
    const experiment = vi.spyOn(testApp.module.get(ExperimentRepository), "listing");
    const calibration = vi.spyOn(testApp.module.get(IotCalibrationDefinitionRepository), "listing");
    const driver = vi.spyOn(testApp.database.$client, "unsafe");
    const result = await useCase.execute(userId, "photosynthesis", 20, false, {
      types: ["protocol", "experiment", "protocol", "calibration_definition", "device"],
      excludeTypes: ["experiment"],
    });
    assertSuccess(result);
    expect(result.value.results.map((row) => row.type).sort()).toEqual(["device", "protocol"]);
    expect(driver).toHaveBeenCalledTimes(1);
    expect(driver.mock.calls[0][0].split("union all")).toHaveLength(2);
    expect(protocol).toHaveBeenCalledTimes(1);
    expect(experiment).not.toHaveBeenCalled();
    expect(calibration).not.toHaveBeenCalled();
  });

  it("excludes kinds even if the caller omits the inclusion list", async () => {
    await seedSearchableResources();
    const result = await useCase.execute(userId, "photosynthesis", 20, true, {
      excludeTypes: ["device", "protocol", "workbook"],
    });
    assertSuccess(result);
    expect(result.value.results.map((row) => row.type).sort()).toEqual([
      "calibration_definition",
      "dashboard",
      "experiment",
      "macro",
      "organization",
      "visualization",
    ]);
  });

  it("returns no rows and sends no SQL when the requested kinds are all disabled or excluded", async () => {
    const driver = vi.spyOn(testApp.database.$client, "unsafe");
    const result = await useCase.execute(userId, "photosynthesis", 20, false, {
      types: ["protocol", "calibration_definition"],
      excludeTypes: ["protocol"],
    });
    assertSuccess(result);
    expect(result.value.results).toEqual([]);
    expect(driver).not.toHaveBeenCalled();
  });

  it("matches the ranked standalone searches for owners, experiment members and strangers", async () => {
    const publicExperiment = await seedSearchableResources();
    const stranger = await testApp.createTestUser({});
    const { experiment: sharedExperiment } = await testApp.createExperiment({
      name: "Photosynthesis shared trial",
      userId,
    });
    const { experiment: privateExperiment } = await testApp.createExperiment({
      name: "Photosynthesis private trial",
      userId,
    });
    await testApp.addExperimentCollaborator(sharedExperiment.id, otherUserId);
    await testApp.database.insert(experimentDashboards).values({
      experimentId: sharedExperiment.id,
      name: "Photosynthesis shared dashboard",
      createdBy: userId,
    });
    const privateOrg = await testApp.createOrganization("Photosynthesis Private Lab", {
      visibility: "private",
    });
    await testApp.addOrganizationMember(privateOrg, userId, "owner");

    const repository = testApp.module.get(GlobalSearchRepository);
    for (const [reader, visibleExperiments] of [
      [userId, [publicExperiment.id, sharedExperiment.id, privateExperiment.id]],
      [otherUserId, [publicExperiment.id, sharedExperiment.id]],
      [stranger, [publicExperiment.id]],
    ] as const) {
      for (const [query, limit, includeCalibrations] of [
        ["photosynthesis", 20, true],
        ["photosynthsis", 2, false],
        ["multispeq", 8, true],
        ["unmatched phrase", 20, true],
      ] as const) {
        const expected = await standaloneSearch(testApp, reader, query, limit, includeCalibrations);
        const actual = await repository.search(reader, query, limit, includeCalibrations);

        assertSuccess(actual);
        expect(actual.value, `${reader} / ${query}`).toEqual(expected);
        if (query === "photosynthesis") {
          const experimentIds = actual.value
            .filter((row) => row.type === "experiment")
            .map((row) => row.id);
          expect(experimentIds.toSorted()).toEqual([...visibleExperiments].sort());
          expect(actual.value.some((row) => row.id === privateOrg)).toBe(reader === userId);
        }
      }
    }
  });

  it("matches a public workbook only through children the reader can find", async () => {
    const org = await testApp.createOrganization();
    await testApp.addOrganizationMember(org, otherUserId);
    const team = await testApp.createTeam(org);
    await testApp.addTeamMember(team, otherUserId);
    const stranger = await testApp.createTestUser({});
    const privateChild = { createdBy: userId, visibility: "private" as const };
    const protocol = await testApp.createProtocol({ ...privateChild, name: "Heliolens" });
    const macro = await testApp.createMacro({ ...privateChild, name: "Pyroflux" });
    await testApp.addResourceGrant({
      resourceType: "protocol",
      resourceId: protocol.id,
      granteeType: "team",
      granteeId: team,
      role: "viewer",
    });
    await testApp.addResourceGrant({
      resourceType: "macro",
      resourceId: macro.id,
      granteeType: "organization",
      granteeId: org,
      role: "viewer",
    });
    const workbook = await testApp.createWorkbook({
      name: "Field notebook",
      visibility: "public",
      createdBy: userId,
      cells: [
        { type: "protocol", payload: { protocolId: protocol.id } },
        { type: "protocol", payload: { protocolId: protocol.id.toUpperCase() } },
        { type: "macro", payload: { macroId: macro.id.replaceAll("-", "") } },
      ],
    });
    const { experiment } = await testApp.createExperiment({ name: "Cyanolattice", userId });
    await testApp.addExperimentCollaborator(experiment.id, otherUserId);
    await testApp.database
      .update(experiments)
      .set({ workbookId: workbook.id })
      .where(eq(experiments.id, experiment.id));
    const collaborator = await testApp.createTestUser({ name: "Luminaria Rowan" });
    await testApp.addExperimentCollaborator(experiment.id, collaborator);

    const repository = testApp.module.get(GlobalSearchRepository);
    for (const [query, ids] of [
      [protocol.name, [protocol.id, workbook.id]],
      [macro.name, [macro.id, workbook.id]],
      [experiment.name, [experiment.id, workbook.id]],
      ["Luminaria", [experiment.id]],
    ] as const) {
      const expected = await standaloneSearch(testApp, otherUserId, query, 20, false);
      const matches = await repository.search(otherUserId, query, 20, false);
      const hidden = await repository.search(stranger, query, 20, false);
      assertSuccess(matches);
      assertSuccess(hidden);
      expect(matches.value).toEqual(expected);
      expect(matches.value.map((row) => row.id).sort()).toEqual([...ids].sort());
      expect(hidden.value).toEqual([]);
    }
  });

  describe("scores for related matches", () => {
    const query = "Solanprobe";

    // Keeping the same record and reader fixes the lexical score and access tier.
    async function scoreFor(type: "workbook" | "experiment", id: string) {
      const repository = testApp.module.get(GlobalSearchRepository);
      const result = await repository.search(otherUserId, query, 20, false);
      assertSuccess(result);
      const row = result.value.find((match) => match.type === type && match.id === id);
      if (!row) throw new Error(`Expected ${type} ${id} in the search results.`);
      return row.score;
    }

    it("adds one workbook bonus per visible matching kind, even when a cell repeats", async () => {
      const common = { name: query, createdBy: userId, visibility: "public" as const };
      const workbook = await testApp.createWorkbook(common);
      const protocol = await testApp.createProtocol(common);
      const hidden = await testApp.createProtocol({
        name: "Solanprobe private",
        createdBy: userId,
        visibility: "private",
      });
      const macro = await testApp.createMacro(common);
      const protocolCell = { type: "protocol", payload: { protocolId: protocol.id } };
      const privateCell = { type: "protocol", payload: { protocolId: hidden.id } };
      const macroCell = { type: "macro", payload: { macroId: macro.id } };
      const base = await scoreFor("workbook", workbook.id);

      async function bonusWith(cells: unknown[]) {
        await testApp.database
          .update(workbooks)
          .set({ cells })
          .where(eq(workbooks.id, workbook.id));
        return (await scoreFor("workbook", workbook.id)) - base;
      }

      expect(await bonusWith([protocolCell])).toBeCloseTo(0.05, 8);
      expect(await bonusWith([protocolCell, protocolCell])).toBeCloseTo(0.05, 8);
      expect(await bonusWith([privateCell])).toBe(0);
      expect(await bonusWith([protocolCell, macroCell])).toBeCloseTo(0.1, 8);
    });

    it("awards a single experiment bonus when both a member and a location match", async () => {
      const { experiment } = await testApp.createExperiment({
        name: query,
        userId,
        visibility: "public",
      });
      const member = await testApp.createTestUser({ name: "Solanprobe Rowan" });
      const score = () => scoreFor("experiment", experiment.id);
      const base = await score();

      const grant = await testApp.addExperimentCollaborator(experiment.id, member);
      expect((await score()) - base).toBeCloseTo(0.05, 8);

      await testApp.addExperimentLocation({
        experimentId: experiment.id,
        name: "Solanprobe Station",
      });
      expect((await score()) - base).toBeCloseTo(0.05, 8);

      await testApp.removeResourceGrant(grant.id);
      expect((await score()) - base).toBeCloseTo(0.05, 8);
    });
  });

  it("ignores an invalid cell reference outside the reader's workbooks", async () => {
    await testApp.createWorkbook({
      name: "Private notebook",
      visibility: "private",
      createdBy: otherUserId,
      cells: [{ type: "protocol", payload: { protocolId: "invalid" } }],
    });
    const protocol = await testApp.createProtocol({ name: "Heliolens", createdBy: userId });
    const result = await useCase.execute(userId, protocol.name, 20, false);
    assertSuccess(result);
    expect(result.value.results.map((row) => row.id)).toEqual([protocol.id]);
  });

  it("finds a legacy calibration definition whose JSONB columns contain serialized objects", async () => {
    const definition = await testApp.createCalibrationDefinition({
      name: "Photosynthesis bench calibration",
      createdBy: userId,
    });
    await testApp.database
      .update(calibrationDefinitions)
      .set({
        captureProcedure: JSON.stringify(definition.captureProcedure),
        outputSchema: JSON.stringify(definition.outputSchema),
      })
      .where(eq(calibrationDefinitions.id, definition.id));

    const standalone = await testApp.module
      .get(IotCalibrationDefinitionRepository)
      .listAccessible(userId, { search: "photosynthesis" });
    const global = await useCase.execute(userId, "photosynthesis", 20, true);

    assertSuccess(standalone);
    expect(standalone.value).toMatchObject([
      {
        id: definition.id,
        captureProcedure: definition.captureProcedure,
        outputSchema: definition.outputSchema,
      },
    ]);
    assertSuccess(global);
    expect(global.value.results).toEqual([
      {
        type: "calibration_definition",
        id: definition.id,
        title: definition.name,
        subtitle: definition.description,
        meta: definition.family,
        parent: null,
      },
    ]);
  });

  it.each(["asc", "desc"] as const)(
    "sorts every kind by display name %s before the cutoff",
    async (direction) => {
      await seedSearchableResources();
      await testApp.createIotDevice({
        createdBy: userId,
        name: null,
        serialNumber: "AAA-photosynthesis",
      });
      await testApp.createIotDevice({
        createdBy: userId,
        name: null,
        serialNumber: "ZZZ-photosynthesis",
      });
      for (const name of ["BBB photosynthesis", "YYY photosynthesis", "Photosynthesis"]) {
        await testApp.createProtocol({ createdBy: userId, name });
      }
      const driver = vi.spyOn(testApp.database.$client, "unsafe");
      const result = await useCase.execute(userId, "photosynthesis", 2, true, {
        sort: [{ field: "name", direction }],
      });
      assertSuccess(result);
      expect(driver).toHaveBeenCalledTimes(1);
      expect(result.value.results.map((row) => row.title)).toEqual(
        direction === "asc"
          ? ["AAA-photosynthesis", "BBB photosynthesis"]
          : ["ZZZ-photosynthesis", "YYY photosynthesis"],
      );
    },
  );

  it("breaks equal scores by ID and then by branch order at the global cutoff", async () => {
    const firstId = "00000000-0000-4000-8000-000000000001";
    const sharedId = "00000000-0000-4000-8000-000000000002";
    const name = "Paleotrellis";
    const common = { name, createdBy: userId };
    await testApp.database
      .insert(protocols)
      .values({ ...common, id: sharedId, family: "multispeq", code: [] });
    await testApp.database
      .insert(macros)
      .values({ ...common, id: firstId, language: "python", filename: name, code: "" });
    await testApp.database.insert(workbooks).values({ ...common, id: sharedId });

    const expected = await standaloneSearch(testApp, userId, name, 3, false);
    expect(expected.map(({ type, id }) => [type, id])).toEqual([
      ["macro", firstId],
      ["protocol", sharedId],
      ["workbook", sharedId],
    ]);
    expect(new Set(expected.map(({ score }) => score)).size).toBe(1);

    const combined = testApp.module.get(GlobalSearchRepository);
    const all = await combined.search(userId, name, 3, false);
    const firstTwo = await combined.search(userId, name, 2, false);

    assertSuccess(all);
    assertSuccess(firstTwo);
    expect(all.value).toEqual(expected);
    expect(firstTwo.value).toEqual(expected.slice(0, 2));
    const named = await combined.search(userId, name, 2, false, {
      sort: [{ field: "name", direction: "desc" }],
    });
    assertSuccess(named);
    expect(named.value).toEqual(expected.slice(0, 2));
  });

  it("matches description text (FTS) and tolerates typos in the name (trigram)", async () => {
    await testApp.createProtocol({
      name: "Bioluminescence",
      description: "quantifies chlorophyll fluorescence",
      createdBy: userId,
    });

    // Description word, matched through the weighted full-text vector.
    const byDescription = await useCase.execute(userId, "chlorophyll", 20, true);
    assertSuccess(byDescription);
    expect(byDescription.value.results.some((r) => r.title === "Bioluminescence")).toBe(true);

    // Misspelled name ("bioluminecence" — missing an 's'), matched through trigram similarity.
    const byTypo = await useCase.execute(userId, "bioluminecence", 20, true);
    assertSuccess(byTypo);
    expect(byTypo.value.results.some((r) => r.title === "Bioluminescence")).toBe(true);
  });

  it("finds names containing punctuation (hyphens/colons) via the literal substring fallback", async () => {
    // FTS sanitizes "ridge-01" to "ridge01" (misses the stored 'ridg'+'-01' lexemes) and the long
    // name keeps trigram similarity below threshold — only the substring ILIKE branch catches it.
    await testApp.createProtocol({
      name: "Ridge-01 canopy reflectance measurement protocol",
      createdBy: userId,
    });

    const result = await useCase.execute(userId, "ridge-01", 20, true);

    assertSuccess(result);
    expect(
      result.value.results.some(
        (r) => r.title === "Ridge-01 canopy reflectance measurement protocol",
      ),
    ).toBe(true);
  });

  it("matches the macro language and protocol family enums (parity with focused search)", async () => {
    // Names/descriptions deliberately omit the enum value — only the enum should match.
    await testApp.createMacro({ name: "Data analysis", language: "python", createdBy: userId });
    await testApp.createProtocol({ name: "Leaf scan", family: "multispeq", createdBy: userId });

    const byLanguage = await useCase.execute(userId, "python", 20, true);
    assertSuccess(byLanguage);
    const macro = byLanguage.value.results.find((r) => r.title === "Data analysis");
    expect(macro?.meta).toBe("python");

    const byFamily = await useCase.execute(userId, "multispeq", 20, true);
    assertSuccess(byFamily);
    const protocol = byFamily.value.results.find((r) => r.title === "Leaf scan");
    expect(protocol?.meta).toBe("multispeq");
  });

  it("finds a workbook through a linked private experiment the user can access", async () => {
    const workbook = await testApp.createWorkbook({
      name: "Trellis notebook",
      createdBy: userId,
    });
    const { experiment } = await testApp.createExperiment({
      name: "Orbitron canopy trial",
      userId,
      visibility: "private",
    });
    await testApp.database
      .update(experiments)
      .set({ workbookId: workbook.id })
      .where(eq(experiments.id, experiment.id));

    const result = await useCase.execute(userId, "orbitron", 20, true);

    assertSuccess(result);
    expect(
      result.value.results.some(
        (searchResult) =>
          searchResult.type === "workbook" && searchResult.title === "Trellis notebook",
      ),
    ).toBe(true);
  });

  it("finds a workbook through a linked protocol or macro name in its cells", async () => {
    const protocol = await testApp.createProtocol({
      name: "Zorptastic fluorometry",
      createdBy: userId,
    });
    const macro = await testApp.createMacro({ name: "Wibblonian transform", createdBy: userId });
    await testApp.createWorkbook({
      name: "Plain notebook A",
      createdBy: userId,
      cells: [{ id: "c1", type: "protocol", payload: { protocolId: protocol.id, version: 1 } }],
    });
    await testApp.createWorkbook({
      name: "Plain notebook B",
      createdBy: userId,
      cells: [{ id: "c1", type: "macro", payload: { macroId: macro.id, language: "python" } }],
    });

    const byProtocol = await useCase.execute(userId, "zorptastic", 20, true);
    assertSuccess(byProtocol);
    expect(
      byProtocol.value.results.some((r) => r.type === "workbook" && r.title === "Plain notebook A"),
    ).toBe(true);

    const byMacro = await useCase.execute(userId, "wibblonian", 20, true);
    assertSuccess(byMacro);
    expect(
      byMacro.value.results.some((r) => r.type === "workbook" && r.title === "Plain notebook B"),
    ).toBe(true);
  });

  it("excludes private experiments the requesting user cannot access", async () => {
    await testApp.createExperiment({
      name: "Secret photosynthesis study",
      userId: otherUserId,
      visibility: "private",
    });

    const result = await useCase.execute(userId, "photosynthesis", 20, true);

    assertSuccess(result);
    expect(result.value.results.some((r) => r.title === "Secret photosynthesis study")).toBe(false);
  });

  it("includes public experiments created by other users", async () => {
    await testApp.createExperiment({
      name: "Open photosynthesis study",
      userId: otherUserId,
      visibility: "public",
    });

    const result = await useCase.execute(userId, "photosynthesis", 20, true);

    assertSuccess(result);
    expect(result.value.results.some((r) => r.title === "Open photosynthesis study")).toBe(true);
  });

  // Cross-type order is one comparable score, not a round-robin over types.
  describe("cross-type ranking", () => {
    it("ranks an exact name match above weaker matches of other types", async () => {
      await testApp.createMacro({
        name: "Helper utilities",
        description: "supporting zephyrine calculations",
        createdBy: userId,
      });
      await testApp.createProtocol({
        name: "Field routine",
        description: "records zephyrine readings",
        createdBy: userId,
      });
      await testApp.createExperiment({ name: "Zephyrine", userId, visibility: "public" });

      const result = await useCase.execute(userId, "zephyrine", 20, true);

      assertSuccess(result);
      // The experiment wins on its name hit, not because experiments are listed first.
      expect(result.value.results[0].title).toBe("Zephyrine");
      expect(result.value.results[0].type).toBe("experiment");
    });

    it("lets one type take more than its share when it holds the best matches", async () => {
      for (let i = 0; i < 10; i++) {
        await testApp.createProtocol({ name: `Vorbulon protocol ${i}`, createdBy: userId });
      }
      await testApp.createMacro({
        name: "Unrelated macro",
        description: "mentions vorbulon in passing",
        createdBy: userId,
      });

      const result = await useCase.execute(userId, "vorbulon", 8, true);

      assertSuccess(result);
      // The old fan-out capped every type at 8; overfetching removes that ceiling, so a
      // limit of 8 can now be filled entirely from the type that matched best.
      expect(result.value.results).toHaveLength(8);
      expect(result.value.results.every((r) => r.type === "protocol")).toBe(true);
    });

    it("orders results by descending score", async () => {
      await testApp.createExperiment({ name: "Grindelwax", userId, visibility: "public" });
      await testApp.createProtocol({
        name: "Grindelwax assay",
        createdBy: userId,
      });
      await testApp.createMacro({
        name: "Unrelated helper",
        description: "grindelwax post-processing",
        createdBy: userId,
      });

      const result = await useCase.execute(userId, "grindelwax", 20, true);

      assertSuccess(result);
      const titles = result.value.results.map((r) => r.title);
      expect(titles).toContain("Grindelwax");
      expect(titles).toContain("Grindelwax assay");
      // A description-only hit ranks below both name hits regardless of its type.
      expect(titles.indexOf("Unrelated helper")).toBeGreaterThan(titles.indexOf("Grindelwax"));
      expect(titles.indexOf("Unrelated helper")).toBeGreaterThan(
        titles.indexOf("Grindelwax assay"),
      );
    });
  });

  // Global search delegates to the same per-type findAlls, so their access scoping
  // applies here too: a private macro/protocol/workbook is undiscoverable to a
  // non-grantee but visible once a grant is held.
  describe("private macro/protocol/workbook scoping", () => {
    it("hides private macro/protocol/workbook from a non-grantee", async () => {
      const orgId = await testApp.createOrganization();
      await testApp.addOrganizationMember(orgId, otherUserId, "owner");
      await testApp.createMacro({
        name: "Hidden photosynthesis macro",
        createdBy: otherUserId,
        visibility: "private",
        organizationId: orgId,
      });
      await testApp.createProtocol({
        name: "Hidden photosynthesis protocol",
        createdBy: otherUserId,
        visibility: "private",
        organizationId: orgId,
      });
      await testApp.createWorkbook({
        name: "Hidden photosynthesis workbook",
        createdBy: otherUserId,
        visibility: "private",
        organizationId: orgId,
      });

      const result = await useCase.execute(userId, "photosynthesis", 20, true);

      assertSuccess(result);
      const titles = result.value.results.map((r) => r.title);
      expect(titles).not.toContain("Hidden photosynthesis macro");
      expect(titles).not.toContain("Hidden photosynthesis protocol");
      expect(titles).not.toContain("Hidden photosynthesis workbook");
    });

    it("hides a private workbook matched only by markdown cell text from an outsider", async () => {
      const orgId = await testApp.createOrganization();
      await testApp.addOrganizationMember(orgId, otherUserId, "owner");
      const workbook = await testApp.createWorkbook({
        name: "Field notebook",
        description: "Observations from the trial",
        createdBy: otherUserId,
        visibility: "private",
        organizationId: orgId,
        cells: [{ id: "m1", type: "markdown", content: "Quorblentine observations" }],
      });

      const toOwner = await useCase.execute(otherUserId, "quorblentine", 20, true);

      assertSuccess(toOwner);
      expect(toOwner.value.results).toContainEqual(
        expect.objectContaining({ type: "workbook", id: workbook.id }),
      );

      const toOutsider = await useCase.execute(userId, "quorblentine", 20, true);

      assertSuccess(toOutsider);
      expect(toOutsider.value.results).not.toContainEqual(
        expect.objectContaining({ type: "workbook", id: workbook.id }),
      );
    });

    it("shows a private macro/protocol/workbook to a grantee", async () => {
      const orgId = await testApp.createOrganization();
      await testApp.addOrganizationMember(orgId, otherUserId, "owner");
      const macro = await testApp.createMacro({
        name: "Shared photosynthesis macro",
        createdBy: otherUserId,
        visibility: "private",
        organizationId: orgId,
      });
      const protocol = await testApp.createProtocol({
        name: "Shared photosynthesis protocol",
        createdBy: otherUserId,
        visibility: "private",
        organizationId: orgId,
      });
      const workbook = await testApp.createWorkbook({
        name: "Shared photosynthesis workbook",
        createdBy: otherUserId,
        visibility: "private",
        organizationId: orgId,
      });
      for (const [resourceType, resourceId] of [
        ["macro", macro.id],
        ["protocol", protocol.id],
        ["workbook", workbook.id],
      ] as const) {
        await testApp.addResourceGrant({
          resourceType,
          resourceId,
          granteeType: "user",
          granteeId: userId,
          role: "viewer",
        });
      }

      const result = await useCase.execute(userId, "photosynthesis", 20, true);

      assertSuccess(result);
      const titles = result.value.results.map((r) => r.title);
      expect(titles).toContain("Shared photosynthesis macro");
      expect(titles).toContain("Shared photosynthesis protocol");
      expect(titles).toContain("Shared photosynthesis workbook");
    });
  });

  // Organizations are a grantee, never a grantable resource, so they carry the
  // directory's boundary rather than the shared resource access scope.
  describe("organizations", () => {
    it("hides a private organization from a non-member and shows it to a member", async () => {
      const orgId = await testApp.createOrganization("Photosynthesis Consortium", {
        visibility: "private",
      });
      await testApp.addOrganizationMember(orgId, otherUserId, "owner");

      const toOutsider = await useCase.execute(userId, "photosynthesis", 20, true);
      assertSuccess(toOutsider);
      expect(toOutsider.value.results.some((r) => r.title === "Photosynthesis Consortium")).toBe(
        false,
      );

      await testApp.addOrganizationMember(orgId, userId, "member");

      const toMember = await useCase.execute(userId, "photosynthesis", 20, true);
      assertSuccess(toMember);
      expect(toMember.value.results.some((r) => r.title === "Photosynthesis Consortium")).toBe(
        true,
      );
    });

    it("never surfaces a personal workspace, even when it matches", async () => {
      // Personal workspaces are named after their owner and are not organizations in
      // product terms — every user having one would make them noise in every search.
      const personalOrgId = await testApp.personalOrganizationId(userId);
      await testApp.database.execute(
        `UPDATE organizations SET name = 'Photosynthesis workspace', visibility = 'public' WHERE id = '${personalOrgId}'`,
      );

      const result = await useCase.execute(userId, "photosynthesis", 20, true);

      assertSuccess(result);
      expect(result.value.results.some((r) => r.type === "organization")).toBe(false);
    });

    it("matches the organization type and returns it as the meta label", async () => {
      // The name deliberately omits the type — only the enum should match, and the
      // spaced spelling is the one the UI shows.
      await testApp.createOrganization("Vorbulon Collective", {
        visibility: "public",
        type: "research_institute",
      });

      const byType = await useCase.execute(userId, "research institute", 20, true);
      assertSuccess(byType);
      const organization = byType.value.results.find((r) => r.title === "Vorbulon Collective");
      expect(organization?.meta).toBe("research_institute");
    });

    it.each([
      ["non_profit", "non-profit"],
      ["research_institute", "Forschungsinstitut"],
      ["government_agency", "Overheidsinstantie"],
    ] as const)("matches the visible %s label %s", async (type, query) => {
      const name = `Vorbulon ${type}`;
      await testApp.createOrganization(name, { visibility: "public", type });

      const result = await useCase.execute(userId, query, 20, true);

      assertSuccess(result);
      expect(result.value.results.some((row) => row.title === name)).toBe(true);
    });

    it("does not match arbitrary fragments inside an organization type", async () => {
      await testApp.createOrganization("Vorbulon Collective", {
        visibility: "public",
        type: "private_company",
      });

      const result = await useCase.execute(userId, "ate", 20, true);

      assertSuccess(result);
      expect(result.value.results.some((row) => row.title === "Vorbulon Collective")).toBe(false);
    });

    it("recognizes owner inside a stored multi-role when ranking organizations", async () => {
      const owned = await testApp.createOrganization("Owned Vorbulon", {
        visibility: "public",
        description: "zephyrine research",
      });
      const member = await testApp.createOrganization("Member Vorbulon", {
        visibility: "public",
        description: "zephyrine research",
      });
      await testApp.addOrganizationMember(owned, userId, "owner");
      await testApp.addOrganizationMember(member, userId, "member");
      await testApp.database
        .update(organizationMembers)
        .set({ role: "owner,admin" })
        .where(eq(organizationMembers.organizationId, owned));

      const repository = testApp.module.get(GlobalSearchRepository);
      const result = await repository.search(userId, "zephyrine", 20, false, {
        types: ["organization"],
      });

      assertSuccess(result);
      const ownedScore = result.value.find((row) => row.id === owned)?.score;
      const memberScore = result.value.find((row) => row.id === member)?.score;
      if (ownedScore === undefined || memberScore === undefined) {
        throw new Error("Expected both organizations in the ranked result set");
      }
      expect(ownedScore).toBeGreaterThan(memberScore);
    });

    it("finds an organization by its location, ranked below a name hit", async () => {
      // Location sits at weight C, so a place-name hit is findable but never outranks an
      // organization whose actual name matches the same term.
      await testApp.createOrganization("Delta Phenotyping Centre", {
        visibility: "public",
        location: "Wageningen, Netherlands",
      });
      await testApp.createOrganization("Wageningen Collective", { visibility: "public" });

      const result = await useCase.execute(userId, "wageningen", 20, true);

      assertSuccess(result);
      const titles = result.value.results
        .filter((r) => r.type === "organization")
        .map((r) => r.title);
      expect(titles).toContain("Delta Phenotyping Centre");
      expect(titles.indexOf("Wageningen Collective")).toBeLessThan(
        titles.indexOf("Delta Phenotyping Centre"),
      );
    });

    // Member and team names are matched only for organizations the caller belongs to.
    // The roster and the team list are both members-only reads — enforced even on a
    // public organization — so an ungated probe would hand back through search exactly
    // what those guards refuse to answer.
    describe("member and team names", () => {
      it("finds an organization by a member's name, but only one the caller belongs to", async () => {
        const colleague = await testApp.createTestUser({ name: "Zephyrina Quibbleworth" });

        const mine = await testApp.createOrganization("Delta Phenotyping Centre", {
          visibility: "public",
        });
        await testApp.addOrganizationMember(mine, userId, "member");
        await testApp.addOrganizationMember(mine, colleague, "member");

        // Same person, an organization the caller has no part in. Public, so the row
        // itself is visible — it is the *member name* that must not match.
        const theirs = await testApp.createOrganization("Rhine Sensors", { visibility: "public" });
        await testApp.addOrganizationMember(theirs, colleague, "member");

        const result = await useCase.execute(userId, "zephyrina", 20, true);

        assertSuccess(result);
        const titles = result.value.results
          .filter((r) => r.type === "organization")
          .map((r) => r.title);
        expect(titles).toContain("Delta Phenotyping Centre");
        expect(titles).not.toContain("Rhine Sensors");
      });

      it("finds an organization by a team's name, under the same gate", async () => {
        const mine = await testApp.createOrganization("Delta Phenotyping Centre", {
          visibility: "public",
        });
        await testApp.addOrganizationMember(mine, userId, "member");
        await testApp.createTeam(mine, "Vorbulon Canopy Squad");

        const theirs = await testApp.createOrganization("Rhine Sensors", { visibility: "public" });
        await testApp.createTeam(theirs, "Vorbulon Canopy Squad");

        const result = await useCase.execute(userId, "vorbulon", 20, true);

        assertSuccess(result);
        const titles = result.value.results
          .filter((r) => r.type === "organization")
          .map((r) => r.title);
        expect(titles).toContain("Delta Phenotyping Centre");
        expect(titles).not.toContain("Rhine Sensors");
      });

      it("does not match a deactivated member's name", async () => {
        // Deactivated and deleted profiles are anonymized on the way out, so matching
        // them would surface a name the response itself would never print.
        const departed = await testApp.createTestUser({
          name: "Grindelwax Thornbury",
          activated: false,
        });
        const orgId = await testApp.createOrganization("Delta Phenotyping Centre", {
          visibility: "public",
        });
        await testApp.addOrganizationMember(orgId, userId, "member");
        await testApp.addOrganizationMember(orgId, departed, "member");

        const result = await useCase.execute(userId, "grindelwax", 20, true);

        assertSuccess(result);
        expect(result.value.results.some((r) => r.type === "organization")).toBe(false);
      });
    });

    it("matches an organization description and links to it by id", async () => {
      const orgId = await testApp.createOrganization("Grindelwax Institute", {
        visibility: "public",
        description: "studies chlorophyll fluorescence",
      });

      const result = await useCase.execute(userId, "chlorophyll", 20, true);

      assertSuccess(result);
      const organization = result.value.results.find((r) => r.type === "organization");
      expect(organization?.id).toBe(orgId);
      expect(organization?.subtitle).toBe("studies chlorophyll fluorescence");
    });
  });
});

async function standaloneSearch(
  { module, database }: TestHarness,
  userId: string,
  search: string,
  limit: number,
  includeCalibrations: boolean,
) {
  const filter = { userId, search };
  const [
    experiments,
    protocols,
    macros,
    workbooks,
    calibrations,
    organizations,
    dashboards,
    visualizations,
    devices,
  ] = await Promise.all([
    module.get(ExperimentRepository).findAll(userId, undefined, undefined, search, limit),
    module.get(ProtocolRepository).findAll(search, undefined, userId, limit),
    module.get(MacroRepository).findAll(filter, limit),
    module.get(WorkbookRepository).findAll(filter, limit),
    includeCalibrations
      ? module.get(IotCalibrationDefinitionRepository).listing(userId, filter).limit(limit)
      : undefined,
    module.get(OrganizationRepository).directoryListing(userId, filter, {}).limit(limit),
    experimentChildListing(database, experimentDashboards, filter).limit(limit),
    experimentChildListing(database, experimentVisualizations, filter).limit(limit),
    module.get(IotDeviceRepository).listing(filter).rows.limit(limit),
  ]);
  assertSuccess(experiments);
  assertSuccess(protocols);
  assertSuccess(macros);
  assertSuccess(workbooks);
  function result(
    type: SearchResultType,
    {
      id,
      name,
      description,
      score,
    }: { id: string; name: string; description: string | null; score: number },
    meta: string | null = null,
    parent: SearchResult["parent"] = null,
  ) {
    return { type, id, title: name, subtitle: description, score, meta, parent };
  }
  function child(type: "dashboard" | "visualization", row: (typeof dashboards)[number]) {
    return result(type, row, null, {
      type: "experiment",
      id: row.parentId,
      title: row.parentTitle,
    });
  }
  return [
    ...experiments.value.map((row) => result("experiment", row)),
    ...protocols.value.map((row) => result("protocol", row, row.family)),
    ...macros.value.map((row) => result("macro", row, row.language)),
    ...workbooks.value.map((row) => result("workbook", row)),
    ...(calibrations ?? []).map(({ definition, score }) =>
      result("calibration_definition", { ...definition, score }, definition.family),
    ),
    ...organizations.map((row) => result("organization", row, row.type)),
    ...dashboards.map((row) => child("dashboard", row)),
    ...visualizations.map((row) => child("visualization", row)),
    ...devices.map(({ device, score }) =>
      result(
        "device",
        {
          id: device.id,
          name: device.name ?? device.serialNumber,
          description: device.name === null ? null : device.serialNumber,
          score,
        },
        device.deviceType,
      ),
    ),
  ]
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, limit);
}
