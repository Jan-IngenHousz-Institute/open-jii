import { zResourceKind } from "@repo/api/domains/metrics/metrics.schema";
import { eq, experiments, workbookVersions } from "@repo/database";

import { DatabricksAdapter } from "../../../common/modules/databricks/databricks.adapter";
import { assertSuccess, failure, success } from "../../../common/utils/fp-utils";
import { ListExperimentsUseCase } from "../../../experiments/application/use-cases/list-experiments/list-experiments";
import { ListMacrosUseCase } from "../../../macros/application/use-cases/list-macros/list-macros";
import { ListProtocolsUseCase } from "../../../protocols/application/use-cases/list-protocols/list-protocols";
import { TestHarness } from "../../../test/test-harness";
import { ListWorkbooksUseCase } from "../../../workbooks/application/use-cases/list-workbooks/list-workbooks";
import { CACHE_PORT } from "../../core/ports/cache.port";
import type { CachePort } from "../../core/ports/cache.port";
import type { ActivityListing } from "../activity-listing";
import { resourceMetricsCacheKey, ResourceMetricsService } from "../resource-metrics.service";

const app = TestHarness.App;
const listings = {
  experiment: () => app.module.get(ListExperimentsUseCase),
  protocol: () => app.module.get(ListProtocolsUseCase),
  macro: () => app.module.get(ListMacrosUseCase),
  workbook: () => app.module.get(ListWorkbooksUseCase),
};
const activity = { field: "activity", direction: "desc" } as const;
const nameDesc = { field: "name", direction: "desc" } as const;

interface Filter {
  userId: string;
  sort: (typeof activity | typeof nameDesc)[];
}

beforeAll(async () => {
  await app.setup();
});
afterAll(async () => {
  await app.teardown();
});
afterEach(() => app.afterEach());

describe.each(zResourceKind.options)("%s activity ordering", (kind) => {
  let userId: string;
  let adapter: DatabricksAdapter;
  let list: Pick<
    ActivityListing<Filter, { id: string; name: string }>,
    "execute" | "executePaginated"
  >;

  beforeEach(async () => {
    await app.beforeEach();
    userId = await app.createTestUser({});
    adapter = app.module.get(DatabricksAdapter);
    list = listings[kind]();
    await app.module
      .get<CachePort>(CACHE_PORT)
      .invalidate(resourceMetricsCacheKey("warehouse", kind));
  });

  async function create(name: string) {
    const resource = { name, createdBy: userId, visibility: "public" as const };
    switch (kind) {
      case "macro":
        return app.createMacro(resource);
      case "protocol":
        return app.createProtocol(resource);
      case "workbook":
        return app.createWorkbook(resource);
      case "experiment":
        return (await app.createExperiment({ name, userId })).experiment;
    }
  }

  function warehouseDown() {
    const error = failure({
      name: "AppError",
      code: "INTERNAL_ERROR",
      message: "warehouse down",
      statusCode: 500,
    });
    if (kind === "experiment") vi.spyOn(adapter, "getScopedDailyActivity").mockResolvedValue(error);
    else vi.spyOn(adapter, "getResourceDailyActivity").mockResolvedValue(error);
  }

  async function seedActivity() {
    // The most active item would come last under the default sort.
    const busy = await create("Zulu");
    const quiet = await create("Alpha");
    const date = new Date().toISOString().slice(0, 10);
    if (kind === "experiment") {
      vi.spyOn(adapter, "getScopedDailyActivity").mockResolvedValue(
        success([
          { date, experimentId: busy.id, measurements: 9 },
          { date, experimentId: quiet.id, measurements: 1 },
        ]),
      );
    } else {
      // The warehouse attributes workbook measurements to versions.
      const [high, low] =
        kind === "workbook"
          ? await app.database
              .insert(workbookVersions)
              .values(
                [busy, quiet].map(({ id }) => ({
                  workbookId: id,
                  version: 1,
                  cells: [],
                  metadata: {},
                  entitySnapshots: { protocols: {}, macros: {} },
                  createdBy: userId,
                })),
              )
              .returning()
          : [busy, quiet];
      const resourceType = kind === "workbook" ? "workbook_version" : kind;
      vi.spyOn(adapter, "getResourceDailyActivity").mockResolvedValue(
        success([
          { date, resourceType, resourceId: high.id, measurements: 9 },
          { date, resourceType, resourceId: low.id, measurements: 1 },
        ]),
      );
    }
    return [busy.id, quiet.id];
  }

  it("uses the same snapshot for page ordering and displayed activity", async () => {
    const ids = await seedActivity();
    const snapshot = vi.spyOn(app.module.get(ResourceMetricsService), "activitySnapshot");
    const page = await list.executePaginated(1, 20, { userId, sort: [activity] });
    assertSuccess(page);
    expect(snapshot).toHaveBeenCalledTimes(1);
    expect(page.value.activityAvailable).toBe(true);
    expect(page.value.items.map((row) => row.id)).toEqual(ids);
    expect(page.value.items.map((row) => row.activity?.measurements)).toEqual([9, 1]);
  });

  it("orders the full list by activity", async () => {
    const ids = await seedActivity();
    const rows = await list.execute({ userId, sort: [activity] });
    assertSuccess(rows);
    expect(rows.value.map((row) => row.id)).toEqual(ids);
  });

  it("keeps the secondary name sort when activity is unavailable", async () => {
    warehouseDown();
    await create("Bravo");
    await create("Alpha");
    const filter = { userId, sort: [activity, nameDesc] };
    const page = await list.executePaginated(1, 20, filter);
    assertSuccess(page);
    expect(page.value.activityAvailable).toBe(false);
    expect(page.value.items.map((row) => row.name)).toEqual(["Bravo", "Alpha"]);
    expect(page.value.items.every((row) => row.activity === null)).toBe(true);
    expect(filter.sort).toEqual([activity, nameDesc]);
  });

  it.each(["overview", "picker"])(
    "uses the default %s order when the only sort is unavailable",
    async (view) => {
      warehouseDown();
      const charlie = await create("Charlie");
      const alpha = await create("Alpha");
      const bravo = await create("Bravo");
      // Experiments default to most recently updated. The other kinds use names.
      if (kind === "experiment") {
        for (const [index, row] of [alpha, bravo, charlie].entries()) {
          await app.database
            .update(experiments)
            .set({ updatedAt: new Date(Date.UTC(2025, 0, index + 1)) })
            .where(eq(experiments.id, row.id));
        }
      }
      const ids =
        kind === "experiment" ? [charlie.id, bravo.id, alpha.id] : [alpha.id, bravo.id, charlie.id];
      const filter = { userId, sort: [activity] };
      if (view === "overview") {
        const page = await list.executePaginated(1, 20, filter);
        assertSuccess(page);
        expect(page.value.activityAvailable).toBe(false);
        expect(page.value.items.map((row) => row.id)).toEqual(ids);
      } else {
        const rows = await list.execute(filter);
        assertSuccess(rows);
        expect(rows.value.map((row) => row.id)).toEqual(ids);
      }
    },
  );

  it("skips metrics for a picker sorted by name", async () => {
    const snapshot = vi.spyOn(app.module.get(ResourceMetricsService), "activitySnapshot");
    assertSuccess(await list.execute({ userId, sort: [nameDesc] }));
    expect(snapshot).not.toHaveBeenCalled();
  });
});
