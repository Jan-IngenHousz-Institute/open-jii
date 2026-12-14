import { BadRequestException } from "@nestjs/common";

import { zReadExperimentRowsToolInput } from "@repo/api/domains/experiment/data/experiment-data.tools.schema";

import { CanAccessGuard } from "../../authorization/can-access.guard";
import { AppError, failure, success } from "../../common/utils/fp-utils";
import { privateRead } from "../../common/utils/private-read";
import { OPERATION_CANCELLED_STATUS } from "../../mcp/internal-operation-dispatch";
import { McpCaller } from "../../mcp/mcp-caller";
import { TestHarness } from "../../test/test-harness";
import { ExperimentDataSourceService } from "../application/services/experiment-data-source.service";
import { GetExperimentDataUseCase } from "../application/use-cases/experiment-data/get-experiment-data/get-experiment-data";
import { GetExperimentTableColumnsUseCase } from "../application/use-cases/experiment-data/get-experiment-table-columns";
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
    vi.spyOn(CanAccessGuard.prototype, "decide").mockResolvedValue(undefined);
    vi.spyOn(app.module.get(ExperimentDataSourceService), "sourceFor").mockResolvedValue(
      "warehouse",
    );
    mockTables([tableName]);
  });
  afterEach(() => {
    vi.useRealTimers();
    app.afterEach();
  });
  afterAll(async () => {
    await app.teardown();
  });

  function mockTables(names: string[]) {
    vi.spyOn(app.module.get(GetExperimentTablesUseCase), "execute").mockResolvedValue(
      success(
        names.map((identifier) => ({
          identifier,
          displayName: "Raw data",
          tableType: "static" as const,
          totalRows: 102,
          latestRowAt: null,
          schemaRevision: null,
          defaultSortColumn: "timestamp",
        })),
      ),
    );
  }

  it("looks up at most three schemas at once and keeps the original table order", async () => {
    vi.useFakeTimers();
    const names = ["first", "second", "third", "fourth", "fifth"];
    mockTables(names);
    const columns = vi
      .spyOn(app.module.get(GetExperimentTableColumnsUseCase), "execute")
      .mockImplementation(async (_id, _user, { tableName }) => {
        await new Promise((resolve) => setTimeout(resolve, tableName === "first" ? 2_000 : 1_000));
        return success({
          columns: [{ name: tableName, type_name: "STRING", type_text: "STRING" }],
        });
      });

    const promise = app.module.get(ExperimentDataTools).listExperimentTables({ id }, context);
    await vi.advanceTimersByTimeAsync(999);
    expect(columns).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(2_001);
    const { tables } = await promise;
    expect(tables.map(({ identifier }) => identifier)).toEqual(names);
    expect(tables.map(({ columns }) => columns[0].name)).toEqual(names);
  });

  it("stops scheduling schemas after one 30-second deadline and tells callers to retry listing", async () => {
    vi.useFakeTimers();
    mockTables(Array.from({ length: 7 }, (_, index) => `table_${index}`));
    const columns = vi
      .spyOn(app.module.get(GetExperimentTableColumnsUseCase), "execute")
      .mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 16_000));
        return success({ columns: [] });
      });

    const promise = app.module.get(ExperimentDataTools).listExperimentTables({ id }, context);
    const refusal = expect(promise).rejects.toThrow(
      /^Listing tables timed out\. Retry list_experiment_tables with the same experiment ID\.$/,
    );
    await vi.advanceTimersByTimeAsync(30_000);
    await refusal;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(columns).toHaveBeenCalledTimes(6);
  });

  it("includes the caller lookup in the deadline and does not start a late read", async () => {
    vi.useFakeTimers();
    vi.spyOn(app.module.get(McpCaller), "resolve").mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve(user), 31_000)),
    );
    const source = vi.spyOn(app.module.get(ExperimentDataSourceService), "sourceFor");
    const promise = app.module.get(ExperimentDataTools).readExperimentRows(input, context);
    const refusal = expect(promise).rejects.toThrow(/timed out.*fewer rows/);
    await vi.advanceTimersByTimeAsync(30_000);
    await refusal;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(source).not.toHaveBeenCalled();
  });

  it("does not restart the deadline between caller lookup and authorization", async () => {
    vi.useFakeTimers();
    vi.spyOn(app.module.get(McpCaller), "resolve").mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve(user), 15_000)),
    );
    const access = vi
      .spyOn(CanAccessGuard.prototype, "decide")
      .mockImplementation(() => new Promise((resolve) => setTimeout(resolve, 16_000)));
    const source = vi.spyOn(app.module.get(ExperimentDataSourceService), "sourceFor");
    const promise = app.module.get(ExperimentDataTools).listExperimentTables({ id }, context);
    const refusal = expect(promise).rejects.toMatchObject({ status: 504 });
    await vi.advanceTimersByTimeAsync(30_000);
    await refusal;
    expect(access).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(source).not.toHaveBeenCalled();
  });

  it.each(["MCP", "HTTP"])(
    "cancels a stalled read when only the %s signal fires",
    async (transport) => {
      const mcp = new AbortController();
      const http = new AbortController();
      const requestInfo = new Request("http://localhost/mcp", { signal: http.signal });
      const read = vi
        .spyOn(app.module.get(GetExperimentDataUseCase), "execute")
        .mockImplementation(() => new Promise(() => undefined));
      const promise = app.module
        .get(ExperimentDataTools)
        .readExperimentRows(input, { signal: mcp.signal, requestInfo });
      await vi.waitFor(() => expect(read).toHaveBeenCalled());
      (transport === "MCP" ? mcp : http).abort();
      await expect(promise).rejects.toMatchObject({ status: OPERATION_CANCELLED_STATUS });
    },
  );

  it("applies one 30-second budget to the listing and the read, aborting a stalled query", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    vi.spyOn(app.module.get(ExperimentDataSourceService), "sourceFor").mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve("warehouse"), 5_000)),
    );
    const read = vi
      .spyOn(app.module.get(GetExperimentDataUseCase), "execute")
      .mockImplementation(() => {
        signal = privateRead.getStore();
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
      .mockRejectedValueOnce(new BadRequestException("secret-filter"))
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
    for (let i = 0; i < 3; i++) {
      await expect(tools.readExperimentRows(input, context)).rejects.toThrow(
        /^Could not read the experiment data. Try again later\.$/,
      );
    }
    await expect(tools.readExperimentRows(input, context)).rejects.toThrow(/fewer rows or columns/);
  });
});
