import { contract } from "@repo/api/contract";
import { eq, experiments, macros, protocols, sql, workbookVersions } from "@repo/database";

import { assertFailure, assertSuccess } from "../../../../common/utils/fp-utils";
import { AttachWorkbookUseCase } from "../../../../experiments/application/use-cases/attach-workbook/attach-workbook";
import { MacroRepository } from "../../../../macros/core/repositories/macro.repository";
import { barrier } from "../../../../test/barrier";
import { notificationsFor } from "../../../../test/resource-audience";
import { TestHarness } from "../../../../test/test-harness";
import { WorkbookVersionRepository } from "../../../core/repositories/workbook-version.repository";
import { WorkbookRepository } from "../../../core/repositories/workbook.repository";
import { IsWorkbookUpgradableUseCase } from "../is-workbook-upgradable/is-workbook-upgradable";
import { PublishIfDriftedUseCase } from "./publish-if-drifted";

describe("PublishIfDriftedUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: PublishIfDriftedUseCase;
  let workbookRepo: WorkbookRepository;
  let versionRepo: WorkbookVersionRepository;
  let userId: string;
  let workbookId: string;

  const versionsOf = async (id: string) => {
    const result = await versionRepo.findByWorkbookId(id);
    assertSuccess(result);
    return result.value.map((version) => version.version);
  };

  const drift = (content: string) =>
    workbookRepo.update(workbookId, {
      cells: [{ id: "md1", type: "markdown", content, isCollapsed: false }],
    });

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({});
    useCase = testApp.module.get(PublishIfDriftedUseCase);
    workbookRepo = testApp.module.get(WorkbookRepository);
    versionRepo = testApp.module.get(WorkbookVersionRepository);
    workbookId = (
      await testApp.createWorkbook({
        name: "Draft workbook",
        cells: [{ id: "md1", type: "markdown", content: "v1", isCollapsed: false }],
        createdBy: userId,
      })
    ).id;
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("rejects stale drafts before publishing or reusing the latest version", async () => {
    await drift("changed");
    const result = await useCase.execute(workbookId, userId, { expectedRevision: "1" });
    assertFailure(result);
    expect(result.error).toMatchObject({ code: "stale_source", statusCode: 409 });
    expect(await versionsOf(workbookId)).toEqual([]);
    assertSuccess(await useCase.execute(workbookId, userId, { expectedRevision: "2" }));
    assertFailure(await useCase.execute(workbookId, userId, { expectedRevision: "1" }));
    expect(await versionsOf(workbookId)).toEqual([1]);
  });

  it("rechecks the draft in the insert transaction after authorization", async () => {
    const spy = vi.spyOn(versionRepo, "create");
    spy.mockImplementationOnce(async (data, revision) => {
      await drift("changed during publish");
      spy.mockRestore();
      return versionRepo.create(data, revision);
    });
    const result = await useCase.execute(workbookId, userId, { expectedRevision: "1" });
    assertFailure(result);
    expect(result.error.code).toBe("stale_source");
    expect(await versionsOf(workbookId)).toEqual([]);
  });

  it("never returns a legacy publisher's older snapshot to a conditional publisher", async () => {
    const create = (...args: Parameters<WorkbookVersionRepository["create"]>) =>
      versionRepo.create(...args);
    const spy = vi.spyOn(versionRepo, "create");
    const ready = barrier();
    const resume = barrier();
    spy.mockImplementationOnce(async (...args) => {
      ready.release();
      await resume.wait;
      return create(...args);
    });
    try {
      const legacy = useCase.execute(workbookId, userId);
      await ready.wait;
      await drift("R2");
      spy.mockImplementationOnce(async (...args) => {
        spy.mockRestore();
        resume.release();
        await legacy;
        return create(...args);
      });
      const current = await useCase.execute(workbookId, userId, { expectedRevision: "2" });
      assertSuccess(current);
      expect(current.value.cells[0]).toMatchObject({ content: "R2" });
      assertFailure(await legacy);
    } finally {
      resume.release();
      spy.mockRestore();
    }
  });

  describe.each(["macro", "protocol"] as const)("%s references", (kind) => {
    let id: string;
    beforeEach(async () => {
      const data = { name: "Shared", createdBy: userId, visibility: "private" as const };
      id = (kind === "macro" ? await testApp.createMacro(data) : await testApp.createProtocol(data))
        .id;
      const payload =
        kind === "macro" ? { macroId: id, language: "python" } : { protocolId: id, version: 1 };
      workbookId = (
        await testApp.createWorkbook({
          ...data,
          cells: [{ id: "ref", type: kind, payload, isCollapsed: false }],
        })
      ).id;
      assertSuccess(await useCase.execute(workbookId, userId));
    });

    async function upgradable() {
      const workbook = await workbookRepo.findById(workbookId);
      assertSuccess(workbook);
      if (!workbook.value) throw new Error("Missing workbook");
      const drifted = await testApp.module.get(IsWorkbookUpgradableUseCase).execute(workbook.value);
      assertSuccess(drifted);
      return drifted.value;
    }

    async function removeSource() {
      if (kind === "macro") assertSuccess(await testApp.module.get(MacroRepository).delete(id));
      else await testApp.database.delete(protocols).where(eq(protocols.id, id));
    }

    it.each([false, true])(
      "reuses intact pins with uppercase IDs (mixed duplicates: %s)",
      async (mixed) => {
        const cell = (ref: string, index: number) => ({
          id: "ref-" + index,
          type: kind,
          payload:
            kind === "macro"
              ? { macroId: ref, language: "python" }
              : { protocolId: ref, version: 1 },
          isCollapsed: false,
        });
        const cells = (mixed ? [id.toUpperCase(), id] : [id.toUpperCase()]).map(cell);
        workbookId = (
          await testApp.createWorkbook({ name: "Original case", createdBy: userId, cells })
        ).id;
        const first = await useCase.execute(workbookId, userId);
        assertSuccess(first);
        expect(first.value.cells).toMatchObject(cells);
        expect(
          Object.keys(first.value.entitySnapshots[kind === "macro" ? "macros" : "protocols"]),
        ).toEqual([id]);
        expect(await upgradable()).toBe(false);
        assertSuccess(await useCase.execute(workbookId, userId));
        assertSuccess(
          await workbookRepo.update(workbookId, { cells: cells.map((_, i) => cell(id, i)) }),
        );
        await removeSource();
        expect(await upgradable()).toBe(false);
        const again = await useCase.execute(workbookId, userId);
        assertSuccess(again);
        expect(again.value).toEqual(first.value);
        expect(await versionsOf(workbookId)).toEqual([1]);
      },
    );

    it("reuses a code-only legacy pin without inventing a change of execution type", async () => {
      const [pin] = await testApp.database
        .select()
        .from(workbookVersions)
        .where(eq(workbookVersions.workbookId, workbookId));
      const attribute = kind === "macro" ? "language" : "family";
      await testApp.database
        .update(workbookVersions)
        .set({
          entitySnapshots: sql`${workbookVersions.entitySnapshots} #- ARRAY[${kind + "s"},${id},${attribute}]::text[]`,
        })
        .where(eq(workbookVersions.id, pin.id));
      expect(await upgradable()).toBe(false);
      const result = await useCase.execute(workbookId, userId);
      assertSuccess(result);
      expect(result.value.id).toBe(pin.id);
      expect(await versionsOf(workbookId)).toEqual([1]);
    });
    it("lets a workbook reader reuse the existing pin but never snapshot a private edit", async () => {
      const reader = await testApp.createTestUser({});
      const denied = await useCase.execute(workbookId, reader);
      assertFailure(denied);
      await testApp.addResourceGrant({
        resourceType: "workbook",
        resourceId: workbookId,
        granteeType: "user",
        granteeId: reader,
        role: "viewer",
      });
      const result = await useCase.execute(workbookId, reader);
      assertSuccess(result);
      expect(result.value.version).toBe(1);
      if (kind === "macro")
        await testApp.database.update(macros).set({ language: "r" }).where(eq(macros.id, id));
      else
        await testApp.database
          .update(protocols)
          .set({ family: "generic" })
          .where(eq(protocols.id, id));
      const changed = await useCase.execute(workbookId, reader);
      assertFailure(changed);
      expect(changed.error.statusCode).toBe(403);
      expect(await versionsOf(workbookId)).toEqual([1]);
    });

    it("attaches the intact pinned version after the source disappears", async () => {
      await removeSource();
      expect(await upgradable()).toBe(false);
      const { experiment } = await testApp.createExperiment({ userId, name: "Pinned" });
      const result = await testApp.module
        .get(AttachWorkbookUseCase)
        .execute(experiment.id, workbookId, userId);
      assertSuccess(result);
      expect(result.value.version).toBe(1);
      expect(await versionsOf(workbookId)).toEqual([1]);
    });

    it.each(["legacy", "edited", "legacy edited"] as const)(
      "identifies a missing source without creating or attaching a version (%s)",
      async (mode) => {
        const { experiment } = await testApp.createExperiment({ userId, name: "Pinned" });
        const { experiment: other } = await testApp.createExperiment({ userId, name: "Empty" });
        const attached = await testApp.module
          .get(AttachWorkbookUseCase)
          .execute(experiment.id, workbookId, userId);
        assertSuccess(attached);
        const get = async () => {
          const result = await workbookRepo.findById(workbookId);
          assertSuccess(result);
          if (!result.value) throw new Error("Missing workbook");
          return result.value;
        };
        const observer = await testApp.createTestUser({});
        await testApp.addResourceGrant({
          resourceType: "workbook",
          resourceId: workbookId,
          granteeType: "user",
          granteeId: observer,
          role: "viewer",
        });
        const { experiment: watching } = await testApp.createExperiment({
          userId: observer,
          name: "Watching",
        });
        assertSuccess(
          await testApp.module
            .get(AttachWorkbookUseCase)
            .execute(watching.id, workbookId, observer),
        );
        if (mode !== "edited") {
          await testApp.database
            .update(workbookVersions)
            .set({ entitySnapshots: { protocols: {}, macros: {} } })
            .where(eq(workbookVersions.id, attached.value.workbookVersionId));
          expect(await upgradable()).toBe(true);
        }
        await removeSource();
        if (mode !== "legacy") {
          const { cells } = await get();
          assertSuccess(
            await workbookRepo.update(workbookId, {
              cells: [
                { id: "note", type: "markdown", content: "Local edit", isCollapsed: false },
                { id: "output", type: "output", producedBy: "note", isCollapsed: false },
                ...cells.map((cell) => {
                  if (cell.type === "macro")
                    return { ...cell, payload: { ...cell.payload, macroId: id.toUpperCase() } };
                  if (cell.type === "protocol")
                    return { ...cell, payload: { ...cell.payload, protocolId: id.toUpperCase() } };
                  return cell;
                }),
              ],
            }),
          );
        }
        expect(await upgradable()).toBe(mode !== "legacy");
        const draft = await get();
        const publish = testApp.resolveOrpcPath(contract.workbooks.publishWorkbookVersion, {
          id: workbookId,
        });
        const attach = testApp.resolveOrpcPath(contract.experiments.attachWorkbook, {
          id: other.id,
        });
        const upgrade = testApp.resolveOrpcPath(contract.experiments.upgradeWorkbookVersion, {
          id: experiment.id,
        });
        for (const [path, body] of [
          [publish, {}],
          [publish, { expectedRevision: draft.revision }],
          [attach, { workbookId }],
          [upgrade, {}],
        ] as const) {
          const reply = await testApp.post(path).withAuth(userId).send(body).expect(409);
          expect(reply.body).toMatchObject({
            defined: true,
            status: 409,
            code: "missing_workbook_source",
            message: expect.stringContaining(id) as unknown,
          });
          expect(reply.body).toHaveProperty("data", {
            kind,
            referenceId: id,
            cellNumber: mode === "legacy" ? 1 : 2,
          });
        }
        const stranger = await testApp.createTestUser({});
        const denied = await testApp.post(publish).withAuth(stranger).send({});
        expect([403, 404]).toContain(denied.status);
        expect(JSON.stringify(denied.body)).not.toContain(id);
        expect(await upgradable()).toBe(mode !== "legacy");
        expect(await versionsOf(workbookId)).toEqual([1]);
        expect(await notificationsFor(testApp, observer)).toEqual([]);
        for (const [experimentId, versionId] of [
          [experiment.id, attached.value.workbookVersionId],
          [other.id, null],
        ] as const) {
          const [current] = await testApp.database
            .select({ version: experiments.workbookVersionId })
            .from(experiments)
            .where(eq(experiments.id, experimentId));
          expect(current.version).toBe(versionId);
        }
      },
    );

    it("does not mistake malformed pinned code for an absent legacy key", async () => {
      await testApp.database
        .update(workbookVersions)
        .set({
          entitySnapshots: sql`${workbookVersions.entitySnapshots} #- ARRAY[${kind + "s"},${id},'code']::text[]`,
        })
        .where(eq(workbookVersions.workbookId, workbookId));
      await removeSource();
      expect(await upgradable()).toBe(true);
      const result = await useCase.execute(workbookId, userId);
      assertFailure(result);
      expect(result.error.code).toBe("missing_workbook_source");
      expect(await versionsOf(workbookId)).toEqual([1]);
    });

    it("keeps a disappearing source during publish distinct from an already missing one", async () => {
      assertSuccess(await workbookRepo.update(workbookId, { metadata: { changed: true } }));
      const spy = vi.spyOn(versionRepo, "create");
      spy.mockImplementationOnce(async (...args) => {
        spy.mockRestore();
        await removeSource();
        return versionRepo.create(...args);
      });
      const result = await useCase.execute(workbookId, userId);
      assertFailure(result);
      expect(result.error.code).toBe("stale_source");
      expect(await versionsOf(workbookId)).toEqual([1]);
    });

    it("rejects incomplete snapshots but permits intentional reference removal", async () => {
      await removeSource();
      assertSuccess(await workbookRepo.update(workbookId, { metadata: { changed: true } }));
      const broken = await useCase.execute(workbookId, userId);
      assertFailure(broken);
      expect(broken.error.code).toBe("missing_workbook_source");
      await drift("removed");
      const clean = await useCase.execute(workbookId, userId);
      assertSuccess(clean);
      expect(clean.value.entitySnapshots).toEqual({ protocols: {}, macros: {} });
      expect(await versionsOf(workbookId)).toEqual([2, 1]);
    });

    it("treats a change of execution type alone as drift", async () => {
      if (kind === "macro") {
        // Leave the execution cache warm with the old language.
        assertSuccess(await testApp.module.get(MacroRepository).findScriptsByIds([id]));
        await testApp.database.update(macros).set({ language: "r" }).where(eq(macros.id, id));
      } else
        await testApp.database
          .update(protocols)
          .set({ family: "generic" })
          .where(eq(protocols.id, id));
      expect(await upgradable()).toBe(true);
      assertSuccess(await useCase.execute(workbookId, userId));
      expect(await upgradable()).toBe(false);
      expect(await versionsOf(workbookId)).toEqual([2, 1]);
    });

    it("waits for a concurrent source edit before deciding to reuse a version", async () => {
      const db = testApp.database;
      const publish = await db.transaction(async (tx) => {
        if (kind === "macro")
          await tx
            .update(macros)
            .set({ code: btoa("changed") })
            .where(eq(macros.id, id));
        else
          await tx
            .update(protocols)
            .set({ code: [{ edited: true }] })
            .where(eq(protocols.id, id));
        const [{ pid }] = await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
        const result = useCase.execute(workbookId, userId);
        await vi.waitFor(
          async () => {
            expect(
              await db.execute(
                sql`SELECT 1 FROM pg_stat_activity WHERE ${pid} = ANY(pg_blocking_pids(pid))`,
              ),
            ).toHaveLength(1);
          },
          { timeout: 3000 },
        );
        return { result };
      });
      const result = await publish.result;
      assertSuccess(result);
      expect(result.value.version).toBe(2);
      expect(await upgradable()).toBe(false);
    });

    it("cannot republish stale code after a second publisher commits", async () => {
      const spy = vi.spyOn(versionRepo, "create");
      const ready = barrier();
      const resume = barrier();
      spy.mockImplementationOnce(async (...args) => {
        ready.release();
        await resume.wait;
        return versionRepo.create(...args);
      });
      const delayed = useCase.execute(workbookId, userId, { expectedRevision: "1" });
      try {
        await ready.wait;
        if (kind === "macro")
          assertSuccess(
            await testApp.module.get(MacroRepository).update(id, { code: btoa("edited") }),
          );
        else
          await testApp.database
            .update(protocols)
            .set({ code: [{ edited: true }] })
            .where(eq(protocols.id, id));
        const recent = await useCase.execute(workbookId, userId, { expectedRevision: "1" });
        assertSuccess(recent);
        expect(recent.value.version).toBe(2);
        const snapshot = recent.value.entitySnapshots;
        expect(kind === "macro" ? snapshot.macros[id].code : snapshot.protocols[id].code).toEqual(
          kind === "macro" ? btoa("edited") : [{ edited: true }],
        );
        resume.release();
        const result = await delayed;
        assertSuccess(result);
        expect(result.value.id).toBe(recent.value.id);
        expect(await versionsOf(workbookId)).toEqual([2, 1]);
      } finally {
        resume.release();
        spy.mockRestore();
      }
    });
  });

  it("requires a fresh read decision if a previously missing source appears", async () => {
    const macro = await testApp.createMacro({ name: "Reappears", createdBy: userId });
    workbookId = (
      await testApp.createWorkbook({
        name: "New",
        createdBy: userId,
        cells: [
          {
            id: "ref",
            type: "macro",
            payload: { macroId: macro.id, language: "python" },
            isCollapsed: false,
          },
        ],
      })
    ).id;
    assertSuccess(await testApp.module.get(MacroRepository).delete(macro.id));
    const spy = vi.spyOn(versionRepo, "create");
    spy.mockImplementationOnce(async (...args) => {
      spy.mockRestore();
      await testApp.database.insert(macros).values(macro);
      return versionRepo.create(...args);
    });
    try {
      const result = await useCase.execute(workbookId, userId);
      assertFailure(result);
      expect(result.error.code).toBe("stale_source");
      expect(await versionsOf(workbookId)).toEqual([]);
      assertSuccess(await useCase.execute(workbookId, userId));
    } finally {
      spy.mockRestore();
    }
  });

  it("publishes a metadata-only change once across two concurrent publishers", async () => {
    assertSuccess(await useCase.execute(workbookId, userId));
    assertSuccess(await workbookRepo.update(workbookId, { metadata: { scale: 2 } }));
    const [legacy, conditional] = await Promise.all([
      useCase.execute(workbookId, userId),
      useCase.execute(workbookId, userId, { expectedRevision: "2" }),
    ]);
    assertSuccess(legacy);
    assertSuccess(conditional);
    expect(conditional.value.metadata).toEqual({ scale: 2 });
    expect(conditional.value.id).toBe(legacy.value.id);
    expect(await versionsOf(workbookId)).toEqual([2, 1]);
  });

  it("publishes version 1 for a workbook with no version yet", async () => {
    const result = await useCase.execute(workbookId, userId);

    assertSuccess(result);
    expect(result.value.version).toBe(1);
    expect(await versionsOf(workbookId)).toEqual([1]);
  });

  it("publishes a new version once the draft differs from the latest", async () => {
    assertSuccess(await useCase.execute(workbookId, userId));
    await drift("v2");

    const result = await useCase.execute(workbookId, userId);

    assertSuccess(result);
    expect(result.value.version).toBe(2);
    expect(await versionsOf(workbookId)).toEqual([2, 1]);
  });

  it("returns the latest version and creates none when the draft already matches it", async () => {
    const first = await useCase.execute(workbookId, userId);
    assertSuccess(first);

    const again = await useCase.execute(workbookId, userId);

    assertSuccess(again);
    expect(again.value.id).toBe(first.value.id);
    expect(await versionsOf(workbookId)).toEqual([1]);
  });

  it("tells the admins of every experiment on an older version, leaving none out", async () => {
    const experimentAdmin = await testApp.createTestUser({ name: "Experiment Admin" });
    const { experiment } = await testApp.createExperiment({
      name: "Experiment on the workbook",
      userId: experimentAdmin,
    });
    assertSuccess(
      await testApp.module
        .get(AttachWorkbookUseCase)
        .execute(experiment.id, workbookId, experimentAdmin),
    );
    await drift("v2");

    assertSuccess(await useCase.execute(workbookId, userId));

    expect(await notificationsFor(testApp, experimentAdmin)).toEqual([
      expect.objectContaining({
        type: "workbook_version_published",
        actorId: userId,
        resourceId: experiment.id,
        params: {
          experimentName: "Experiment on the workbook",
          workbookName: "Draft workbook",
          version: "2",
        },
      }),
    ]);
    expect(await notificationsFor(testApp, userId)).toEqual([]);
  });

  it("leaves out the experiment the version is made for", async () => {
    const attach = testApp.module.get(AttachWorkbookUseCase);
    const experimentOn = async (adminId: string, name: string) => {
      const { experiment } = await testApp.createExperiment({ name, userId: adminId });
      assertSuccess(await attach.execute(experiment.id, workbookId, adminId));
      return experiment.id;
    };
    const skippedAdmin = await testApp.createTestUser({ name: "Skipped Admin" });
    const otherAdmin = await testApp.createTestUser({ name: "Other Admin" });
    const skippedExperiment = await experimentOn(skippedAdmin, "Skipped experiment");
    const otherExperiment = await experimentOn(otherAdmin, "Other experiment");
    await drift("v2");

    assertSuccess(
      await useCase.execute(workbookId, userId, { forExperimentId: skippedExperiment }),
    );

    expect(await notificationsFor(testApp, skippedAdmin)).toEqual([]);
    expect(await notificationsFor(testApp, otherAdmin)).toEqual([
      expect.objectContaining({ resourceId: otherExperiment }),
    ]);
  });

  it("returns not found for an unknown workbook", async () => {
    const result = await useCase.execute("00000000-0000-0000-0000-000000000000", userId);

    assertFailure(result);
    expect(result.error.statusCode).toBe(404);
  });
});
