import {
  BadRequestException,
  GatewayTimeoutException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import type { McpContext } from "@nestjs/mcp";
import type { z } from "zod";

import { WellKnownColumnTypes } from "@repo/api/domains/experiment/data/experiment-data.schema";
import {
  zListExperimentTablesToolInput,
  zListExperimentTablesToolOutput,
  zReadExperimentRowsToolInput,
  zReadExperimentRowsToolOutput,
} from "@repo/api/domains/experiment/data/experiment-data.tools.schema";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import { CanAccess } from "../../authorization/can-access.decorator";
import { ErrorCodes } from "../../common/utils/error-codes";
import { AppError } from "../../common/utils/fp-utils";
import type { Result } from "../../common/utils/fp-utils";
import { privateRead } from "../../common/utils/private-read";
import { McpCaller } from "../../mcp/mcp-caller";
import { ExperimentDataSourceService } from "../application/services/experiment-data-source.service";
import { GetExperimentDataUseCase } from "../application/use-cases/experiment-data/get-experiment-data/get-experiment-data";
import { GetExperimentTableColumnsUseCase } from "../application/use-cases/experiment-data/get-experiment-table-columns";
import { GetExperimentTablesUseCase } from "../application/use-cases/experiment-data/get-experiment-tables";

const READ_TIMEOUT_MS = 30_000;
const COLUMN_BATCH_SIZE = 3;
type CallerContext = Pick<McpContext, "authInfo" | "signal">;

function valueOf<T>(result: Result<T>) {
  if (result.isFailure()) throw result.error;
  return result.value;
}

@Injectable()
export class ExperimentDataTools {
  constructor(
    private readonly caller: McpCaller,
    private readonly dataSource: ExperimentDataSourceService,
    private readonly tables: GetExperimentTablesUseCase,
    private readonly columns: GetExperimentTableColumnsUseCase,
    private readonly rows: GetExperimentDataUseCase,
  ) {}

  @CanAccess({ resource: "experiment", action: "read" })
  @Tool({
    ...TOOL_REGISTRY.list_experiment_tables,
    inputSchema: zListExperimentTablesToolInput,
    outputSchema: zListExperimentTablesToolOutput,
  })
  async listExperimentTables(
    { id }: z.infer<typeof zListExperimentTablesToolInput>,
    context: CallerContext,
  ) {
    return this.read(context, "tables", async (signal) => {
      const { tables, columnsFor } = await this.listing(id, context, signal);
      const listed: z.infer<typeof zListExperimentTablesToolOutput>["tables"] = [];
      // Each cold schema lookup can issue its own warehouse query.
      for (let start = 0; start < tables.length; start += COLUMN_BATCH_SIZE) {
        const batch = tables.slice(start, start + COLUMN_BATCH_SIZE);
        const resolved = await Promise.all(
          batch.map(async (table) => ({ ...table, columns: await columnsFor(table.identifier) })),
        );
        listed.push(...resolved);
      }
      return zListExperimentTablesToolOutput.parse({ tables: listed });
    });
  }

  @CanAccess({ resource: "experiment", action: "read" })
  @Tool({
    ...TOOL_REGISTRY.read_experiment_rows,
    inputSchema: zReadExperimentRowsToolInput,
    outputSchema: zReadExperimentRowsToolOutput,
  })
  async readExperimentRows(
    input: z.infer<typeof zReadExperimentRowsToolInput>,
    context: CallerContext,
  ) {
    const { id, tableName, columns, filters, page, pageSize } = input;
    return this.read(context, "rows", async (signal) => {
      const { tables, columnsFor, userId, source } = await this.listing(id, context, signal);
      const table = tables.find(({ identifier }) => identifier === tableName);
      if (!table) throw AppError.notFound();

      if (columns || filters?.length) {
        const listed = await columnsFor(tableName);
        const names = new Set(listed.map((column) => column.name));
        const filterable = new Set(names);
        for (const column of listed) {
          if (column.type_text === WellKnownColumnTypes.CONTRIBUTOR) {
            filterable.add(column.name + ".id");
          }
        }
        if (
          columns?.some((name) => !names.has(name)) ||
          filters?.some(({ column }) => !filterable.has(column))
        ) {
          throw AppError.badRequest();
        }
      }

      signal.throwIfAborted();
      const result = valueOf(
        await this.rows.execute(
          id,
          userId,
          {
            tableName,
            page,
            pageSize,
            columns: columns?.join(","),
            filters,
            orderBy: table.defaultSortColumn,
            orderDirection: "DESC",
          },
          source,
        ),
      ).at(0);
      if (!result?.data) throw AppError.internal();
      if (result.data.truncated || result.data.rows.length > pageSize) {
        throw AppError.badRequest("Page too large", ErrorCodes.PAGE_TOO_LARGE);
      }
      const returned = result.data.columns.filter(({ name }) => !columns || columns.includes(name));
      return zReadExperimentRowsToolOutput.parse({
        ...result,
        columns: returned,
        rows: result.data.rows.map((row) =>
          Object.fromEntries(returned.map(({ name }) => [name, row[name]])),
        ),
        nextPage: page < result.totalPages ? page + 1 : null,
      });
    });
  }

  private async listing(id: string, context: CallerContext, signal: AbortSignal) {
    const user = await this.caller.resolve(context);
    const source = await this.dataSource.sourceFor(user);
    signal.throwIfAborted();
    const tables = valueOf(await this.tables.execute(id, user.id, source));
    const columnsFor = async (tableName: string) => {
      signal.throwIfAborted();
      return valueOf(await this.columns.execute(id, user.id, { tableName }, source)).columns;
    };
    return { tables, columnsFor, userId: user.id, source };
  }

  private async read<T>(
    context: CallerContext,
    operation: "tables" | "rows",
    run: (signal: AbortSignal) => Promise<T>,
  ) {
    const deadline = new AbortController();
    const signal = AbortSignal.any([deadline.signal, context.signal]);
    const timer = setTimeout(() => deadline.abort(), READ_TIMEOUT_MS);
    const timeout = new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(AppError.timeout()), { once: true });
    });
    try {
      signal.throwIfAborted();
      const read = privateRead.run({ signal }, run, signal);
      return await Promise.race([read, timeout]);
    } catch (error) {
      if (signal.aborted || (error instanceof AppError && error.statusCode === 504)) {
        throw new GatewayTimeoutException(
          operation === "tables"
            ? "Listing tables timed out. Retry list_experiment_tables with the same experiment ID."
            : "The read timed out. Ask for fewer rows with a smaller pageSize.",
        );
      }
      if (error instanceof UnauthorizedException) throw error;
      if (error instanceof AppError) {
        if (error.code === String(ErrorCodes.PAGE_TOO_LARGE)) {
          throw new BadRequestException("Ask for fewer rows or columns.");
        }
        if (error.statusCode === 404) {
          throw new NotFoundException("Table unavailable. Check list_experiment_tables.");
        }
        if (error.statusCode === 400) {
          throw new BadRequestException(
            "Check the listed columns and filter values. Use contributor pseudonyms where shown.",
          );
        }
      }
      throw new InternalServerErrorException(
        "Could not read the experiment data. Try again later.",
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
