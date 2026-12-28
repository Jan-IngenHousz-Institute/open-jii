import type { AnyProcedureContract } from "@orpc/contract";
import { z } from "zod";

import { contract } from "@repo/api/contract";
import { zRowRevision } from "@repo/api/shared/revision";
import {
  eq,
  experimentDashboards,
  experimentLocations,
  experimentVisualizations,
  experiments,
  flows,
  sql,
  workbookVersions,
  workbooks,
} from "@repo/database";

import { assertSuccess } from "../../common/utils/fp-utils";
import { TestHarness } from "../../test/test-harness";
import { WorkbookRepository } from "../../workbooks/core/repositories/workbook.repository";
import { EmbargoProcessorService } from "../application/services/embargo-processor.service";
import { AttachWorkbookUseCase } from "../application/use-cases/attach-workbook/attach-workbook";
import { DetachWorkbookUseCase } from "../application/use-cases/detach-workbook/detach-workbook";
import { SetWorkbookVersionUseCase } from "../application/use-cases/set-workbook-version/set-workbook-version";
import { UpgradeWorkbookVersionUseCase } from "../application/use-cases/upgrade-workbook-version/upgrade-workbook-version";

// Two tasks of the service on one database.
const first = TestHarness.App;
const second = TestHarness.peer();
const apps = [first, second];

const routes = contract.experiments;
const zVersioned = z.looseObject({ revision: zRowRevision });

const chart = (name: string) => ({
  name,
  chartFamily: "basic",
  chartType: "line",
  config: { xAxisTitle: "Time" },
  dataConfig: {
    tableName: "readings",
    dataSources: [{ tableName: "readings", columnName: "value", role: "y" }],
  },
});

const graph = (name: string) => {
  const sample = first.sampleFlowGraph();
  return { ...sample, nodes: sample.nodes.map((node) => ({ ...node, name })) };
};

let userId: string;
let experimentId: string;

const path = (route: AnyProcedureContract, params: Record<string, string> = {}) =>
  first.resolveOrpcPath(route, { id: experimentId, ...params });

async function created(route: AnyProcedureContract, body: object) {
  const response = await first.post(path(route)).withAuth(userId).send(body).expect(201);
  return z.object({ id: z.guid(), revision: zRowRevision }).parse(response.body);
}

interface Resource {
  kind: string;
  table:
    | typeof experiments
    | typeof experimentVisualizations
    | typeof experimentDashboards
    | typeof flows;
  method: "patch" | "put";
  body: (name: string) => object;
  /** What a read shows of that body, when it is not the same. */
  saved?: (name: string) => object;
  create: () => Promise<{ id: string; revision: string; url: string; list?: string }>;
}

const resources: Resource[] = [
  {
    kind: "experiment",
    table: experiments,
    method: "patch",
    body: (name) => ({ name }),
    create: () =>
      Promise.resolve({ id: experimentId, revision: "1", url: path(routes.updateExperiment) }),
  },
  {
    kind: "chart",
    table: experimentVisualizations,
    method: "patch",
    body: chart,
    async create() {
      const row = await created(routes.createExperimentVisualization, chart("Original"));
      return {
        ...row,
        url: path(routes.updateExperimentVisualization, { visualizationId: row.id }),
        list: path(routes.listExperimentVisualizations),
      };
    },
  },
  {
    kind: "dashboard",
    table: experimentDashboards,
    method: "patch",
    body: (name) => ({ name }),
    async create() {
      const row = await created(routes.createExperimentDashboard, { name: "Original" });
      return {
        ...row,
        url: path(routes.updateExperimentDashboard, { dashboardId: row.id }),
        list: path(routes.listExperimentDashboards),
      };
    },
  },
  {
    kind: "flow",
    table: flows,
    method: "put",
    body: graph,
    saved: (name) => ({ graph: graph(name) }),
    create: async () => ({
      ...(await created(routes.createFlow, graph("Original"))),
      url: path(routes.updateFlow),
    }),
  },
];

beforeAll(async () => {
  for (const app of apps) await app.setup();
});

beforeEach(async () => {
  await first.beforeEach();
  userId = await first.createTestUser();
  ({
    experiment: { id: experimentId },
  } = await first.createExperiment({ name: "Original", userId }));
});

afterEach(() => {
  first.afterEach();
});

afterAll(async () => {
  await second.teardown();
  await first.teardown();
});

/** Holds the row until both requests wait on it, so they meet at the write itself. */
async function together<T>(
  table: Resource["table"],
  id: string,
  requests: () => Promise<T>[],
): Promise<T[]> {
  let answers: Promise<T[]> | undefined;
  await first.database.transaction(async (tx) => {
    await tx.execute(sql`SELECT 1 FROM ${table} WHERE id = ${id} FOR UPDATE`);
    answers = Promise.all(requests());
    await vi.waitFor(
      async () => {
        const [{ waiting }] = await first.database.execute<{ waiting: number }>(
          sql`SELECT count(*)::int AS waiting FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        );
        expect(waiting).toBe(2);
      },
      { timeout: 5000, interval: 20 },
    );
  });
  if (!answers) throw new Error("Nothing was sent");
  return answers;
}

/** Every row an edit of any of the four could reach. */
const stored = () =>
  Promise.all(
    [experiments, experimentLocations, experimentVisualizations, experimentDashboards, flows].map(
      (table) => first.database.select().from(table).orderBy(table.id),
    ),
  );

describe.each(resources)(
  "the revision of $kind",
  ({ table, method, body, saved = body, create }) => {
    const edit = (app: TestHarness, url: string, name: string, expectedRevision?: string) =>
      app[method](url)
        .withAuth(userId)
        .send({ ...body(name), expectedRevision });

    const names = ["First", "Second"];

    it("lets one of two simultaneous edits through on two app instances", async () => {
      const { id, revision, url } = await create();
      const answers = await together(table, id, () => [
        edit(first, url, names[0], revision).then(),
        edit(second, url, names[1], revision).then(),
      ]);

      expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
      expect(answers.find(({ status }) => status === 409)?.body).toMatchObject({
        code: "stale_source",
        message: "Refresh the changed resource and reapply your edit to its current revision.",
      });
      const winner = answers.findIndex(({ status }) => status === 200);
      const answer = zVersioned.parse(answers[winner].body);
      expect(Number(answer.revision)).toBeGreaterThan(Number(revision));
      expect(answer).toMatchObject(saved(names[winner]));
      const read = await second.get(url).withAuth(userId).expect(200);
      expect(read.body).toMatchObject({ ...saved(names[winner]), revision: answer.revision });
    });

    it("applies both simultaneous edits when neither names a revision", async () => {
      const { id, url } = await create();
      const answers = await together(table, id, () => [
        edit(first, url, names[0]).then(),
        edit(second, url, names[1]).then(),
      ]);

      expect(answers.map(({ status }) => status)).toEqual([200, 200]);
      // Each answer carries the revision its own edit wrote, so the higher one is what stays.
      const revisions = answers.map(({ body }) => zVersioned.parse(body).revision);
      const last = Number(revisions[0]) > Number(revisions[1]) ? 0 : 1;
      expect(revisions[0]).not.toBe(revisions[1]);
      answers.forEach(({ body }, index) => expect(body).toMatchObject(saved(names[index])));
      const read = await first.get(url).withAuth(userId).expect(200);
      expect(read.body).toMatchObject({ ...saved(names[last]), revision: revisions[last] });
    });

    it("changes nothing when it refuses an edit", async () => {
      const { revision, url } = await create();
      await first.addExperimentLocation({ experimentId, name: "Field" });
      const newer = await edit(first, url, "Newer", revision).expect(200);
      const current = zVersioned.parse(newer.body).revision;
      const before = await stored();

      await edit(second, url, "Older", revision).expect(409);
      await edit(second, url, "Ahead", "999999999999999999999999").expect(409);
      await edit(second, url, "Malformed", "01").expect(400);
      await second[method](url).withAuth(userId).send({ expectedRevision: current }).expect(400);
      await second[method](url).withAuth(userId).send({}).expect(400);

      expect(await stored()).toEqual(before);
      await edit(second, url, "Current", current).expect(200);
    });

    it("returns the revision from every read", async () => {
      const { revision, url, list } = await create();
      const read = async (from: string) =>
        (await first.get(from).withAuth(userId).expect(200)).body as unknown;
      expect(await read(url)).toMatchObject({ revision });
      if (list) expect(await read(list)).toMatchObject([{ revision }]);
    });
  },
);

it("refuses an edit of a flow that was deleted and created again", async () => {
  const url = path(routes.updateFlow);
  const old = await created(routes.createFlow, graph("Old"));
  await first.database.delete(flows).where(eq(flows.id, old.id));
  const recreated = await created(routes.createFlow, graph("New"));

  await first
    .put(url)
    .withAuth(userId)
    .send({ ...graph("Late"), expectedRevision: old.revision })
    .expect(409);
  const read = await first.get(url).withAuth(userId).expect(200);
  expect(read.body).toMatchObject({ ...recreated, graph: graph("New") });
  // Flows older than their revision column have revision 1, so no new flow may.
  expect(Number(old.revision)).toBeGreaterThan(1);
});

describe("the revision of an experiment", () => {
  const revision = async () => {
    const [row] = await first.database
      .select({ revision: experiments.revision })
      .from(experiments)
      .where(eq(experiments.id, experimentId));
    return Number(row.revision);
  };

  it("is part of the access read and the lists", async () => {
    const get = async (url: string) =>
      (await first.get(url).withAuth(userId).expect(200)).body as unknown;
    const row = { id: experimentId, revision: "1" };
    expect(await get(path(routes.getExperimentAccess))).toMatchObject({ experiment: row });
    expect(await get(path(routes.listExperiments))).toMatchObject([row]);
    expect(await get(path(routes.listHomeExperiments))).toMatchObject({ experiments: [row] });
    expect(await get("/api/v1/search?view=experiment")).toMatchObject({ data: [row] });
  });

  it("is checked before the rules for an archived or public experiment", async () => {
    const url = path(routes.updateExperiment);
    const edit = (body: object) => first.patch(url).withAuth(userId).send(body);
    await edit({ status: "archived" }).expect(200);
    await edit({ name: "Renamed", expectedRevision: "1" }).expect(409);
    await edit({ name: "Renamed", expectedRevision: "2" }).expect(403);
    await edit({ status: "active", expectedRevision: "1" }).expect(409);
    await edit({ status: "active", expectedRevision: "2" }).expect(200);

    await first.database
      .update(experiments)
      .set({ visibility: "public" })
      .where(eq(experiments.id, experimentId));
    const embargoUntil = new Date().toISOString();
    await edit({ embargoUntil, expectedRevision: "3" }).expect(409);
    await edit({ embargoUntil, expectedRevision: "4" }).expect(400);
  });

  it("moves with a visibility change", async () => {
    await first
      .patch(path(routes.setVisibility))
      .withAuth(userId)
      .send({ visibility: "public" })
      .expect(200);
    expect(await revision()).toBe(2);
  });

  it("moves when the private period ends", async () => {
    await first.database
      .update(experiments)
      .set({ embargoUntil: new Date(Date.now() - 1000) })
      .where(eq(experiments.id, experimentId));
    expect(await revision()).toBe(2);
    await first.module.get(EmbargoProcessorService).processExpiredEmbargoes();
    expect(await revision()).toBe(3);
  });

  it("moves with every workbook change, and the flow's with it", async () => {
    const cells = (content: string) => [
      { id: "md1", type: "markdown" as const, content, isCollapsed: false },
    ];
    const workbook = await first.createWorkbook({
      name: "Steps",
      cells: cells("v1"),
      createdBy: userId,
    });
    const flowRevision = async () => {
      const [row] = await first.database
        .select({ revision: flows.revision })
        .from(flows)
        .where(eq(flows.experimentId, experimentId));
      return Number(row.revision);
    };
    const attach = () =>
      first.module.get(AttachWorkbookUseCase).execute(experimentId, workbook.id, userId);

    const attached = await attach();
    assertSuccess(attached);
    expect(await revision()).toBe(2);
    const flowRevisions = [await flowRevision()];

    assertSuccess(
      await first.module.get(WorkbookRepository).update(workbook.id, { cells: cells("v2") }),
    );
    assertSuccess(
      await first.module.get(UpgradeWorkbookVersionUseCase).execute(experimentId, userId),
    );
    expect(await revision()).toBe(3);
    flowRevisions.push(await flowRevision());

    assertSuccess(
      await first.module
        .get(SetWorkbookVersionUseCase)
        .execute(experimentId, attached.value.workbookVersionId, userId),
    );
    expect(await revision()).toBe(4);
    flowRevisions.push(await flowRevision());
    expect(new Set(flowRevisions).size).toBe(3);
    expect(flowRevisions).toEqual([...flowRevisions].sort((a, b) => a - b));

    assertSuccess(await first.module.get(DetachWorkbookUseCase).execute(experimentId, userId));
    expect(await revision()).toBe(5);

    // Deleting the workbook clears both links through their foreign keys.
    assertSuccess(await attach());
    const before = await revision();
    await first.database
      .delete(workbookVersions)
      .where(eq(workbookVersions.workbookId, workbook.id));
    await first.database.delete(workbooks).where(eq(workbooks.id, workbook.id));
    expect(await revision()).toBe(before + 2);
  });

  it("stays when only a chart, dashboard, flow or location changes", async () => {
    const old = new Date("2020-01-01T00:00:00.000Z");
    const touched = async (write: () => Promise<unknown>) => {
      await first.database
        .update(experiments)
        .set({ updatedAt: old })
        .where(eq(experiments.id, experimentId));
      await write();
      const [row] = await first.database
        .select({ updatedAt: experiments.updatedAt })
        .from(experiments)
        .where(eq(experiments.id, experimentId));
      expect(row.updatedAt.getTime()).toBeGreaterThan(old.getTime());
    };

    for (const { create, method, body } of resources.filter(({ kind }) => kind !== "experiment")) {
      let url = "";
      await touched(async () => ({ url } = await create()));
      await touched(() => first[method](url).withAuth(userId).send(body("Edited")).expect(200));
    }
    await touched(() => first.addExperimentLocation({ experimentId, name: "Field" }));
    expect(await revision()).toBe(1);
  });

  it("follows every column except the date a change elsewhere sets", async () => {
    const columns = await first.database.execute<{ column: string }>(sql`
      SELECT column_name AS column FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'experiments' AND is_generated = 'NEVER'
      EXCEPT
      SELECT event_object_column FROM information_schema.triggered_update_columns
      WHERE event_object_schema = 'public' AND trigger_name = 'experiments_revision'`);
    expect(columns.map(({ column }) => column)).toEqual(["updated_at"]);
  });
});
