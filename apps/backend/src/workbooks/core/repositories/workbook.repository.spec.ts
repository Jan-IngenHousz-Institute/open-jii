import { StatusCodes } from "http-status-codes";
import { randomUUID } from "node:crypto";

import { contract } from "@repo/api/contract";
import { and, eq, experiments, resourceGrants, sql } from "@repo/database";

import { assertSuccess } from "../../../common/utils/fp-utils";
import { TestHarness } from "../../../test/test-harness";
import type { SuperTestResponse } from "../../../test/test-harness";
import type { WorkbookFilter } from "./workbook.repository";
import { WorkbookRepository } from "./workbook.repository";

describe("WorkbookRepository", () => {
  const testApp = TestHarness.App;
  let repository: WorkbookRepository;
  let testUserId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    testUserId = await testApp.createTestUser({});
    repository = testApp.module.get(WorkbookRepository);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const searchWorkbooks = async (query: string, asUser: string = testUserId) => {
    const result = await repository.findAll({ search: query, userId: asUser }, 20);
    assertSuccess(result);
    return result.value.map((workbook) => workbook.name);
  };

  describe("visible experiment counts", () => {
    it("orders the list and each page by the count the reader sees on the workbook", async () => {
      const reader = await testApp.createTestUser({});
      const unused = await testApp.createWorkbook({ name: "Alpha", createdBy: reader });
      const used = await testApp.createWorkbook({ name: "Bravo", createdBy: reader });
      const { experiment } = await testApp.createExperiment({
        name: "Private trial",
        userId: testUserId,
        visibility: "private",
      });
      await testApp.database
        .update(experiments)
        .set({ workbookId: used.id })
        .where(eq(experiments.id, experiment.id));

      for (const userId of [testUserId, reader]) {
        const filter: WorkbookFilter = { userId, sort: [{ field: "usedBy", direction: "desc" }] };
        const empty = { id: unused.id, experimentCount: 0 };
        const linked = { id: used.id, experimentCount: userId === testUserId ? 1 : 0 };
        const expected = userId === testUserId ? [linked, empty] : [empty, linked];

        const detail = await repository.findById(used.id, userId);
        assertSuccess(detail);
        expect(detail.value).toMatchObject(linked);
        const list = await repository.findAll(filter);
        assertSuccess(list);
        expect(list.value).toMatchObject(expected);
        for (const [index, item] of expected.entries()) {
          const page = await repository.findPage(index + 1, 1, filter);
          assertSuccess(page);
          expect(page.value).toMatchObject({ totalCount: 2, items: [item] });
        }
      }
    });

    it("counts public and shared experiments once, respects revocation and skips archived rows", async () => {
      const reader = await testApp.createTestUser({});
      const workbook = await testApp.createWorkbook({ name: "Field guide", createdBy: reader });
      const { experiment } = await testApp.createExperiment({
        name: "Private",
        userId: testUserId,
      });
      await testApp.createExperiment({ name: "Public", userId: testUserId, visibility: "public" });
      await testApp.createExperiment({
        name: "Archived",
        userId: testUserId,
        visibility: "public",
        status: "archived",
      });
      await testApp.database.update(experiments).set({ workbookId: workbook.id });

      const grant = await testApp.addExperimentCollaborator(experiment.id, reader);
      const team = await testApp.createTeam(await testApp.personalOrganizationId(reader));
      await testApp.addTeamMember(team, reader);
      const teamGrant = await testApp.addResourceGrant({
        resourceType: "experiment",
        resourceId: experiment.id,
        granteeType: "team",
        granteeId: team,
        role: "viewer",
      });
      const shared = await repository.findAll({ userId: reader, search: "Field" });
      assertSuccess(shared);
      expect(shared.value).toMatchObject([{ id: workbook.id, experimentCount: 2 }]);
      const anonymous = await repository.findById(workbook.id);
      assertSuccess(anonymous);
      expect(anonymous.value?.experimentCount).toBe(1);

      await testApp.removeResourceGrant(grant.id);
      const throughTeam = await repository.findById(workbook.id, reader);
      assertSuccess(throughTeam);
      expect(throughTeam.value?.experimentCount).toBe(2);

      await testApp.removeResourceGrant(teamGrant.id);
      const revoked = await repository.findById(workbook.id, reader);
      assertSuccess(revoked);
      expect(revoked.value?.experimentCount).toBe(1);
    });
  });

  describe("findAll search coverage", () => {
    it.each([
      ["markdown", { id: "m1", type: "markdown", content: "Chloroplast observations" }],
      [
        "question",
        {
          id: "q1",
          type: "question",
          name: "observations",
          question: { kind: "open_ended", text: "Describe chloroplast activity" },
        },
      ],
    ])("matches text inside a %s cell", async (_type, cell) => {
      const name = `Cell notebook ${randomUUID()}`;
      await testApp.createWorkbook({ name, createdBy: testUserId, cells: [cell] });

      expect(await searchWorkbooks("chloroplast")).toContain(name);
    });

    it.each([
      [
        "multi-choice option",
        {
          id: "q1",
          type: "question",
          name: "observations",
          question: { kind: "multi_choice", text: "Select an organelle", options: ["Chloroplast"] },
        },
      ],
      [
        "question name",
        {
          id: "q1",
          type: "question",
          name: "chloroplast",
          question: { kind: "open_ended", text: "Describe the sample" },
        },
      ],
      [
        "output cell",
        { id: "o1", type: "output", producedBy: "p1", data: { result: "Chloroplast" } },
      ],
    ])("does not match text inside a %s", async (_field, cell) => {
      const name = `Excluded cell notebook ${randomUUID()}`;
      await testApp.createWorkbook({ name, createdBy: testUserId, cells: [cell] });

      const matchingName = `Matching cell notebook ${randomUUID()}`;
      await testApp.createWorkbook({
        name: matchingName,
        createdBy: testUserId,
        cells: [{ id: "m1", type: "markdown", content: "Chloroplast" }],
      });

      const names = await searchWorkbooks("chloroplast");
      expect(names).toContain(matchingName);
      expect(names).not.toContain(name);
    });

    it("saves a two-megabyte markdown cell without exceeding the tsvector limit", async () => {
      const content = Array.from(
        { length: 180000 },
        (_, index) => `lexeme${index.toString(36).padStart(5, "0")}`,
      ).join(" ");
      expect(Buffer.byteLength(content)).toBeGreaterThan(2 * 1024 * 1024);
      await expect(
        testApp.database.execute(sql`select to_tsvector('english', ${content})`),
      ).rejects.toMatchObject({ cause: { code: "54000" } });

      const result = await repository.create(
        {
          name: `Large cell notebook ${randomUUID()}`,
          cells: [{ id: "m1", type: "markdown", content }],
        },
        testUserId,
      );

      assertSuccess(result);
      expect(result.value[0].cells).toEqual([{ id: "m1", type: "markdown", content }]);
    });

    it("keeps words separated across escaped whitespace in cell text", async () => {
      const name = `Whitespace notebook ${randomUUID()}`;
      await testApp.createWorkbook({
        name,
        createdBy: testUserId,
        cells: [{ id: "m1", type: "markdown", content: "Observe\nchloroplast\tactivity" }],
      });

      expect(await searchWorkbooks("chloroplast")).toContain(name);
    });

    it("ranks name above description above repeated cell text with the same creator", async () => {
      const suffix = randomUUID();
      const nameMatch = `Chloroplast notebook ${suffix}`;
      const descriptionMatch = `Description notebook ${suffix}`;
      const cellMatch = `Cell notebook ${suffix}`;
      await testApp.createWorkbook({ name: nameMatch, createdBy: testUserId });
      await testApp.createWorkbook({
        name: descriptionMatch,
        description: "Chloroplast",
        createdBy: testUserId,
      });
      await testApp.createWorkbook({
        name: cellMatch,
        createdBy: testUserId,
        cells: [{ id: "m1", type: "markdown", content: "Chloroplast ".repeat(40) }],
      });

      const names = await searchWorkbooks("chloroplast");

      expect(names).toEqual(expect.arrayContaining([nameMatch, descriptionMatch, cellMatch]));
      expect(names.indexOf(nameMatch)).toBeLessThan(names.indexOf(descriptionMatch));
      expect(names.indexOf(descriptionMatch)).toBeLessThan(names.indexOf(cellMatch));
    });

    it("matches the name", async () => {
      await testApp.createWorkbook({
        name: "Calibration helper workbook",
        createdBy: testUserId,
      });

      expect(await searchWorkbooks("calibration")).toContain("Calibration helper workbook");
    });

    it("matches the description", async () => {
      await testApp.createWorkbook({
        name: "Snarf notebook",
        description: "computes transpiration index",
        createdBy: testUserId,
      });

      expect(await searchWorkbooks("transpiration")).toContain("Snarf notebook");
    });

    it("matches the creator's name", async () => {
      const creator = await testApp.createTestUser({ name: "Ada Lovelace" });
      await testApp.createWorkbook({ name: "Blorp analysis", createdBy: creator });

      expect(await searchWorkbooks("lovelace")).toContain("Blorp analysis");
    });

    it("ranks a name match above a creator-only match", async () => {
      const creator = await testApp.createTestUser({ name: "Photosynthesis Researcher" });
      await testApp.createWorkbook({
        name: "Photosynthesis workbook",
        createdBy: testUserId,
      });
      await testApp.createWorkbook({ name: "Maize field notebook", createdBy: creator });

      const names = await searchWorkbooks("photosynthesis");

      expect(names).toContain("Photosynthesis workbook");
      expect(names).toContain("Maize field notebook");
      expect(names.indexOf("Photosynthesis workbook")).toBeLessThan(
        names.indexOf("Maize field notebook"),
      );
    });

    it("matches a linked experiment's name", async () => {
      const workbook = await testApp.createWorkbook({
        name: "Trellis notebook",
        createdBy: testUserId,
      });
      const { experiment } = await testApp.createExperiment({
        name: "Orbitron canopy trial",
        userId: testUserId,
      });
      await testApp.database
        .update(experiments)
        .set({ workbookId: workbook.id })
        .where(eq(experiments.id, experiment.id));

      expect(await searchWorkbooks("orbitron")).toContain("Trellis notebook");
    });

    it("matches a linked experiment's description", async () => {
      const workbook = await testApp.createWorkbook({
        name: "Brindle notebook",
        createdBy: testUserId,
      });
      const { experiment } = await testApp.createExperiment({
        name: "Fallow field trial",
        description: "quantifies evapotranspiration across plots",
        userId: testUserId,
      });
      await testApp.database
        .update(experiments)
        .set({ workbookId: workbook.id })
        .where(eq(experiments.id, experiment.id));

      expect(await searchWorkbooks("evapotranspiration")).toContain("Brindle notebook");
    });

    it("does not match a linked private experiment the requesting user cannot access", async () => {
      const otherUser = await testApp.createTestUser({});
      const workbook = await testApp.createWorkbook({
        name: "Sable notebook",
        createdBy: otherUser,
      });
      const { experiment } = await testApp.createExperiment({
        name: "Confidential xenobotany trial",
        userId: otherUser,
        visibility: "private",
      });
      await testApp.database
        .update(experiments)
        .set({ workbookId: workbook.id })
        .where(eq(experiments.id, experiment.id));

      expect(await searchWorkbooks("xenobotany")).not.toContain("Sable notebook");
    });

    it("matches a linked public experiment owned by another user", async () => {
      const otherUser = await testApp.createTestUser({});
      const workbook = await testApp.createWorkbook({
        name: "Topaz notebook",
        createdBy: otherUser,
      });
      const { experiment } = await testApp.createExperiment({
        name: "Open heliotropism trial",
        userId: otherUser,
        visibility: "public",
      });
      await testApp.database
        .update(experiments)
        .set({ workbookId: workbook.id })
        .where(eq(experiments.id, experiment.id));

      expect(await searchWorkbooks("heliotropism")).toContain("Topaz notebook");
    });

    it("does not match an archived linked experiment", async () => {
      const workbook = await testApp.createWorkbook({
        name: "Umber notebook",
        createdBy: testUserId,
      });
      const { experiment } = await testApp.createExperiment({
        name: "Obsolete gravitropism trial",
        userId: testUserId,
        status: "archived",
      });
      await testApp.database
        .update(experiments)
        .set({ workbookId: workbook.id })
        .where(eq(experiments.id, experiment.id));

      expect(await searchWorkbooks("gravitropism")).not.toContain("Umber notebook");
    });

    it("matches a linked protocol's name (via a cell reference, using the live name)", async () => {
      const protocol = await testApp.createProtocol({
        name: "Chlorophyll fluorometry",
        createdBy: testUserId,
      });
      // Cell references the protocol by id only (no payload.name) — the match must come from the
      // live protocol row, and the workbook name deliberately shares no term with it.
      await testApp.createWorkbook({
        name: "Zephyr notebook",
        createdBy: testUserId,
        cells: [
          { id: "cell-1", type: "protocol", payload: { protocolId: protocol.id, version: 1 } },
        ],
      });

      expect(await searchWorkbooks("chlorophyll")).toContain("Zephyr notebook");
    });

    it("matches a linked macro's name (via a cell reference, using the live name)", async () => {
      const macro = await testApp.createMacro({
        name: "Voronoi tessellation",
        createdBy: testUserId,
      });
      await testApp.createWorkbook({
        name: "Quill notebook",
        createdBy: testUserId,
        cells: [
          { id: "cell-1", type: "macro", payload: { macroId: macro.id, language: "python" } },
        ],
      });

      expect(await searchWorkbooks("voronoi")).toContain("Quill notebook");
    });

    it.each([false, true])(
      "counts a workbook once across pages with repeated legacy references (organization filter %s)",
      async (scoped) => {
        const reader = await testApp.createTestUser({});
        const organizationId = await testApp.createOrganization();
        await testApp.addOrganizationMember(organizationId, testUserId, "owner");
        const search = "Solanlens";
        const protocol = await testApp.createProtocol({
          name: search,
          createdBy: testUserId,
          visibility: "public",
        });
        const hidden = await testApp.createMacro({
          name: search,
          createdBy: testUserId,
          visibility: "private",
        });
        const book = { createdBy: testUserId, organizationId, visibility: "public" } as const;
        const reference = (protocolId: string) => ({ type: "protocol", payload: { protocolId } });
        const legacyId = `{${protocol.id.replaceAll("-", "").toUpperCase()}}`;
        const linked = await testApp.createWorkbook({
          ...book,
          name: "Canopy notebook",
          cells: [reference(legacyId), reference(legacyId)],
        });
        const direct = await testApp.createWorkbook({ ...book, name: search });
        await testApp.createWorkbook({
          ...book,
          name: "Excluded notebook",
          cells: [
            reference(`${protocol.id.slice(0, -1)}z`),
            reference("invalid"),
            { type: "protocol", payload: {} },
            { type: "macro", payload: { macroId: hidden.id } },
          ],
        });

        const filter = {
          search,
          userId: reader,
          organizationId: scoped ? organizationId : undefined,
          sort: [{ field: "name" as const, direction: "asc" as const }],
        };
        for (const [index, ids] of [[linked.id], [direct.id], []].entries()) {
          const page = await repository.findPage(index + 1, 1, filter);
          assertSuccess(page);
          expect(page.value.totalCount).toBe(2);
          expect(page.value.items.map((row) => row.id)).toEqual(ids);
        }
      },
    );

    it("does not match a stale/label payload.name that differs from the live entity name", async () => {
      const protocol = await testApp.createProtocol({
        name: "Actual protocol name",
        createdBy: testUserId,
      });
      // The cell carries a stale label; searching it must NOT surface the workbook (we match live).
      await testApp.createWorkbook({
        name: "Cobalt notebook",
        createdBy: testUserId,
        cells: [
          {
            id: "cell-1",
            type: "protocol",
            payload: { protocolId: protocol.id, version: 1, name: "Stalelabelxyz" },
          },
        ],
      });

      expect(await searchWorkbooks("stalelabelxyz")).not.toContain("Cobalt notebook");
      expect(await searchWorkbooks("actual protocol name")).toContain("Cobalt notebook");
    });

    it("does prefix matching", async () => {
      await testApp.createWorkbook({
        name: "Spectral analysis workbook",
        createdBy: testUserId,
      });

      expect(await searchWorkbooks("spectr")).toContain("Spectral analysis workbook");
    });

    it("matches names case-insensitively", async () => {
      await testApp.createWorkbook({
        name: "Casefold Canopy Workbook",
        createdBy: testUserId,
      });

      expect(await searchWorkbooks("CASEFOLD")).toContain("Casefold Canopy Workbook");
    });

    it("does stemming", async () => {
      await testApp.createWorkbook({
        name: "Running average workbook",
        createdBy: testUserId,
      });

      expect(await searchWorkbooks("run")).toContain("Running average workbook");
    });

    it("tolerates a typo via trigram matching", async () => {
      await testApp.createWorkbook({ name: "Bioluminescence", createdBy: testUserId });

      expect(await searchWorkbooks("bioluminecence")).toContain("Bioluminescence");
    });

    it("matches names containing punctuation", async () => {
      await testApp.createWorkbook({
        name: "Ridge-01 canopy workbook",
        createdBy: testUserId,
      });

      expect(await searchWorkbooks("ridge-01")).toContain("Ridge-01 canopy workbook");
    });

    it("excludes a deactivated creator from name matching", async () => {
      const ghost = await testApp.createTestUser({ name: "Calib Specter", activated: false });
      await testApp.createWorkbook({ name: "Hidden ledger", createdBy: ghost });

      expect(await searchWorkbooks("specter")).not.toContain("Hidden ledger");
    });

    it("excludes a soft-deleted creator from name matching", async () => {
      const deletedCreator = await testApp.createTestUser({
        name: "Removed Researcher",
        deletedAt: new Date(),
      });
      await testApp.createWorkbook({ name: "Ordinary notebook", createdBy: deletedCreator });

      expect(await searchWorkbooks("researcher")).not.toContain("Ordinary notebook");
    });

    it("respects the requested search result limit", async () => {
      for (const suffix of ["Alpha", "Bravo", "Charlie"]) {
        await testApp.createWorkbook({
          name: `Limitprobe ${suffix}`,
          createdBy: testUserId,
        });
      }

      const result = await repository.findAll({ search: "limitprobe", userId: testUserId }, 2);

      assertSuccess(result);
      expect(result.value).toHaveLength(2);
    });
  });

  describe("grant teardown on delete", () => {
    let owner: string;
    let grantee: string;

    beforeEach(async () => {
      owner = await testApp.createTestUser({ name: "Teardown Owner" });
      grantee = await testApp.createTestUser({ name: "Teardown Grantee" });
    });

    /** The grants on one resource — no FK cascade cleans `resource_grants` up. */
    const grantsFor = (resourceId: string) =>
      testApp.database
        .select()
        .from(resourceGrants)
        .where(
          and(
            eq(resourceGrants.resourceType, "workbook"),
            eq(resourceGrants.resourceId, resourceId),
          ),
        );

    async function sharedWorkbook() {
      const resource = await testApp.createWorkbook({ name: "W", createdBy: owner });
      await testApp.addResourceGrant({
        resourceType: "workbook",
        resourceId: resource.id,
        granteeType: "user",
        granteeId: grantee,
        role: "viewer",
      });
      // Only the share above: a creator holds no grant on what they create.
      expect(await grantsFor(resource.id)).toHaveLength(1);
      return resource;
    }

    it("deletes the workbook's grants along with it", async () => {
      const resource = await sharedWorkbook();

      assertSuccess(await repository.delete(resource.id));

      expect(await grantsFor(resource.id)).toHaveLength(0);
    });
  });
});

/**
 * Access scoping for workbook listing: a private workbook is only visible to
 * owning-org members and grantees; public workbooks are visible to everyone. Mirrors the experiment `findAll` scoping.
 */
describe("WorkbookRepository — list access scoping", () => {
  const testApp = TestHarness.App;
  let repository: WorkbookRepository;
  let owner: string;
  let orgId: string;
  let privateId: string;
  let publicId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    repository = testApp.module.get(WorkbookRepository);

    owner = await testApp.createTestUser({ name: "Workbook Owner" });
    orgId = await testApp.createOrganization();
    await testApp.addOrganizationMember(orgId, owner, "owner");

    const priv = await testApp.createWorkbook({
      name: "Private workbook",
      createdBy: owner,
      visibility: "private",
      organizationId: orgId,
    });
    privateId = priv.id;

    const pub = await testApp.createWorkbook({
      name: "Public workbook",
      createdBy: owner,
      visibility: "public",
      organizationId: orgId,
    });
    publicId = pub.id;
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const listIdsFor = async (userId: string | undefined) => {
    const result = await repository.findAll({ userId });
    assertSuccess(result);
    return result.value.map((w) => w.id);
  };

  it("hides a private workbook from a stranger but shows the public one", async () => {
    const stranger = await testApp.createTestUser({ name: "Stranger" });

    const ids = await listIdsFor(stranger);

    expect(ids).toContain(publicId);
    expect(ids).not.toContain(privateId);
  });

  it("shows a private workbook to a member of the owning organization", async () => {
    const orgMember = await testApp.createTestUser({ name: "Org Member" });
    await testApp.addOrganizationMember(orgId, orgMember, "member");

    const ids = await listIdsFor(orgMember);

    expect(ids).toContain(privateId);
    expect(ids).toContain(publicId);
  });

  it("shows a private workbook to a direct user grantee", async () => {
    const grantee = await testApp.createTestUser({ name: "User Grantee" });
    await testApp.addResourceGrant({
      resourceType: "workbook",
      resourceId: privateId,
      granteeType: "user",
      granteeId: grantee,
      role: "viewer",
    });

    const ids = await listIdsFor(grantee);

    expect(ids).toContain(privateId);
  });

  it("shows a private workbook to a member of a grantee organization", async () => {
    const orgGrantee = await testApp.createTestUser({ name: "Org Grantee" });
    const granteeOrgId = await testApp.createOrganization();
    await testApp.addOrganizationMember(granteeOrgId, orgGrantee, "member");
    await testApp.addResourceGrant({
      resourceType: "workbook",
      resourceId: privateId,
      granteeType: "organization",
      granteeId: granteeOrgId,
      role: "viewer",
    });

    const ids = await listIdsFor(orgGrantee);

    expect(ids).toContain(privateId);
  });

  it("shows the owner both workbooks", async () => {
    const ids = await listIdsFor(owner);

    expect(ids).toContain(privateId);
    expect(ids).toContain(publicId);
  });

  it("shows only public workbooks when there is no caller", async () => {
    const ids = await listIdsFor(undefined);

    expect(ids).toContain(publicId);
    expect(ids).not.toContain(privateId);
  });

  it("keeps scope=related as a relationship view, unaffected by visibility", async () => {
    const other = await testApp.createTestUser({ name: "Other Author" });
    const othersWorkbook = await testApp.createWorkbook({
      name: "Someone else's workbook",
      createdBy: other,
      visibility: "public",
    });

    const result = await repository.findAll({ scope: "related", userId: owner });
    assertSuccess(result);
    const ids = result.value.map((w) => w.id);

    expect(ids).toEqual(expect.arrayContaining([privateId, publicId]));
    expect(ids).not.toContain(othersWorkbook.id);
  });

  it("does not surface a public workbook via a private linked protocol's name to a stranger", async () => {
    // A public workbook references a private protocol. Probing the private
    // protocol's name must not reveal the association to a caller who cannot
    // read that protocol, yet the linked-name search
    // still works for someone who can (the owning-org member).
    const linkedProtocol = await testApp.createProtocol({
      name: "Xylophonium reagent",
      createdBy: owner,
      visibility: "private",
      organizationId: orgId,
    });
    const holderWorkbook = await testApp.createWorkbook({
      name: "Plain holder workbook",
      createdBy: owner,
      visibility: "public",
      organizationId: orgId,
      cells: [
        {
          id: "p1",
          type: "protocol",
          isCollapsed: false,
          payload: { protocolId: linkedProtocol.id, version: 1 },
        },
      ],
    });

    const stranger = await testApp.createTestUser({ name: "Prober" });
    const strangerHits = await repository.findAll({ search: "Xylophonium", userId: stranger });
    assertSuccess(strangerHits);
    expect(strangerHits.value.map((w) => w.id)).not.toContain(holderWorkbook.id);

    const ownerHits = await repository.findAll({ search: "Xylophonium", userId: owner });
    assertSuccess(ownerHits);
    expect(ownerHits.value.map((w) => w.id)).toContain(holderWorkbook.id);
  });
});

/**
 * Private-at-create round-trip: the create route accepts an optional visibility
 * (default public) and persists it; the update body never carries visibility.
 */
describe("WorkbookController — create with visibility", () => {
  const testApp = TestHarness.App;
  let testUserId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    testUserId = await testApp.createTestUser({ name: "Creator" });
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const createPath = () => testApp.resolveOrpcPath(contract.workbooks.createWorkbook);

  it("persists visibility=private when requested", async () => {
    const response: SuperTestResponse<{ id: string; visibility: string }> = await testApp
      .post(createPath())
      .withAuth(testUserId)
      .send({ name: "Private at create", visibility: "private" })
      .expect(StatusCodes.CREATED);

    expect(response.body.visibility).toBe("private");
  });

  it("defaults to public when visibility is omitted", async () => {
    const response: SuperTestResponse<{ id: string; visibility: string }> = await testApp
      .post(createPath())
      .withAuth(testUserId)
      .send({ name: "Default visibility" })
      .expect(StatusCodes.CREATED);

    expect(response.body.visibility).toBe("public");
  });
});
