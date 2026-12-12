import { zReadExperimentRowsToolInput } from "@repo/api/domains/experiment/data/experiment-data.tools.schema";

import { AppError, failure, success } from "../../common/utils/fp-utils";
import { privateRead } from "../../common/utils/private-read";
import { McpCaller } from "../../mcp/mcp-caller";
import { TestHarness } from "../../test/test-harness";
import { ExperimentDataSourceService } from "../application/services/experiment-data-source.service";
import { GetExperimentDataUseCase } from "../application/use-cases/experiment-data/get-experiment-data/get-experiment-data";
import { GetExperimentTablesUseCase } from "../application/use-cases/experiment-data/get-experiment-tables";
import { ExperimentDataTools } from "./experiment-data.tools";

describe("ExperimentDataTools", () => {
  const app = TestHarness.App;
  const id = crypto.randomUUID();
  const user = { id: crypto.randomUUID(), email: "reader@example.com", name: "Reader" };
  const tableName = "raw_data";
  const input = zReadExperimentRowsToolInput.parse({ id, tableName });
  const context = { signal: new AbortController().signal };

  beforeAll(async () => {
    await app.setup();
  });
  beforeEach(async () => {
    await app.beforeEach();
    vi.spyOn(app.module.get(McpCaller), "resolve").mockResolvedValue(user);
    vi.spyOn(app.module.get(ExperimentDataSourceService), "sourceFor").mockResolvedValue(
      "warehouse",
    );
    vi.spyOn(app.module.get(GetExperimentTablesUseCase), "execute").mockResolvedValue(
      success([
        {
          identifier: tableName,
          displayName: "Raw data",
          tableType: "static",
          totalRows: 102,
          latestRowAt: null,
          schemaRevision: null,
          defaultSortColumn: "timestamp",
        },
      ]),
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    app.afterEach();
  });
  afterAll(async () => {
    await app.teardown();
  });

  it("applies one 30-second budget to the listing and the read, aborting a stalled query", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    vi.spyOn(app.module.get(ExperimentDataSourceService), "sourceFor").mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve("warehouse"), 5_000)),
    );
    const read = vi
      .spyOn(app.module.get(GetExperimentDataUseCase), "execute")
      .mockImplementation(() => {
        signal = privateRead.getStore()?.signal;
        return new Promise(() => undefined);
      });

    const promise = app.module.get(ExperimentDataTools).readExperimentRows(input, context);
    const refusal = expect(promise).rejects.toThrow(/timed out.*fewer rows/);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(read).toHaveBeenCalledWith(
      id,
      user.id,
      expect.objectContaining({ tableName, page: 1, pageSize: 100 }),
      "warehouse",
    );
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await refusal;
    expect(signal?.aborted).toBe(true);
    expect(privateRead.getStore()).toBeUndefined();
  });

  it("keeps statements and cells out of failures and refuses a page cut by the source", async () => {
    const tools = app.module.get(ExperimentDataTools);
    const read = vi.spyOn(app.module.get(GetExperimentDataUseCase), "execute");
    read
      .mockResolvedValueOnce(failure(AppError.internal("SELECT secret-filter")))
      .mockRejectedValueOnce(new SyntaxError("secret-cell"))
      .mockResolvedValueOnce(
        success([
          {
            name: tableName,
            catalog_name: "internal",
            schema_name: "internal",
            page: 1,
            pageSize: 100,
            totalRows: 102,
            totalPages: 2,
            data: { columns: [], rows: [{ id: "secret-cell" }], totalRows: 1, truncated: true },
          },
        ]),
      );
    for (let i = 0; i < 2; i++) {
      await expect(tools.readExperimentRows(input, context)).rejects.toThrow(
        /^Could not read the experiment data. Try again later\.$/,
      );
    }
    await expect(tools.readExperimentRows(input, context)).rejects.toThrow(/fewer rows or columns/);
  });
});
