import { Injectable } from "@nestjs/common";
import type { z } from "zod";

import type { FlagUser } from "@repo/analytics";
import { WellKnownColumnTypes } from "@repo/api/domains/experiment/data/experiment-data.schema";
import {
  zListExperimentTablesToolOutput,
  zReadExperimentRowsToolOutput,
} from "@repo/api/domains/experiment/data/experiment-data.tools.schema";
import type { zReadExperimentRowsToolInput } from "@repo/api/domains/experiment/data/experiment-data.tools.schema";

import { CanAccessGuard } from "../../../../authorization/can-access.guard";
import { ErrorCodes } from "../../../../common/utils/error-codes";
import { AppError, failure, tryCatch } from "../../../../common/utils/fp-utils";
import type { Result } from "../../../../common/utils/fp-utils";
import { privateRead } from "../../../../common/utils/private-read";
import { OperationCancelledException } from "../../../../mcp/internal-operation-dispatch";
import { ExperimentDataSourceService } from "../../services/experiment-data-source.service";
import { GetExperimentDataUseCase } from "./get-experiment-data/get-experiment-data";
import { GetExperimentTableColumnsUseCase } from "./get-experiment-table-columns";
import { GetExperimentTablesUseCase } from "./get-experiment-tables";

const READ_TIMEOUT_MS = 30_000;
const COLUMN_BATCH_SIZE = 3;
// Start the deadline before the caller lookup as well as the data queries.
type ResolveUser = () => Promise<FlagUser>;

@Injectable()
export class ReadAgentExperimentDataUseCase {
  constructor(
    private readonly access: CanAccessGuard,
    private readonly dataSource: ExperimentDataSourceService,
    private readonly tables: GetExperimentTablesUseCase,
    private readonly columns: GetExperimentTableColumnsUseCase,
    private readonly rows: GetExperimentDataUseCase,
  ) {}

  listTables(id: string, resolveUser: ResolveUser, callerSignal: AbortSignal) {
    return this.read(id, resolveUser, callerSignal, "tables", async (user, signal) => {
      const { tables, columnsFor } = await this.listing(id, user, signal);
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

  readRows(
    input: z.infer<typeof zReadExperimentRowsToolInput>,
    resolveUser: ResolveUser,
    callerSignal: AbortSignal,
  ) {
    const { id, tableName, columns, filters, page, pageSize } = input;
    return this.read(id, resolveUser, callerSignal, "rows", async (user, signal) => {
      const { tables, columnsFor, userId, source } = await this.listing(id, user, signal);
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
      const result = this.valueOf(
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

  private async listing(id: string, user: FlagUser, signal: AbortSignal) {
    const source = await this.dataSource.sourceFor(user);
    signal.throwIfAborted();
    const tables = this.valueOf(await this.tables.execute(id, user.id, source));
    const columnsFor = async (tableName: string) => {
      signal.throwIfAborted();
      return this.valueOf(await this.columns.execute(id, user.id, { tableName }, source)).columns;
    };
    return { tables, columnsFor, userId: user.id, source };
  }

  private valueOf<T>(result: Result<T>) {
    if (result.isFailure()) throw result.error;
    return result.value;
  }

  private async read<T>(
    id: string,
    resolveUser: ResolveUser,
    callerSignal: AbortSignal,
    operation: "tables" | "rows",
    run: (user: FlagUser, signal: AbortSignal) => Promise<T>,
  ): Promise<Result<T>> {
    if (callerSignal.aborted) throw new OperationCancelledException();
    const timeout = AppError.timeout(
      operation === "tables"
        ? "Listing tables timed out. Retry list_experiment_tables with the same experiment ID."
        : "The read timed out. Ask for fewer rows with a smaller pageSize.",
    );
    const deadline = new AbortController();
    const signal = AbortSignal.any([deadline.signal, callerSignal]);
    const timer = setTimeout(() => deadline.abort(), READ_TIMEOUT_MS);
    const aborted = new Promise<Result<never>>((resolve, reject) => {
      signal.addEventListener(
        "abort",
        () => {
          if (deadline.signal.aborted) resolve(failure(timeout));
          else reject(new OperationCancelledException());
        },
        { once: true },
      );
    });
    try {
      const read = privateRead.run(signal, async () => {
        // Use the guard's decision inside the deadline. Only data failures need rewriting.
        const user = await resolveUser();
        signal.throwIfAborted();
        await this.access.decide(user.id, { resource: "experiment", action: "read" }, id);
        signal.throwIfAborted();
        return tryCatch(
          () => run(user, signal),
          (error) => this.readError(error, timeout),
        );
      });
      return await Promise.race([read, aborted]);
    } finally {
      clearTimeout(timer);
    }
  }

  private readError(error: unknown, timeout: AppError): AppError {
    if (error instanceof AppError) {
      if (error.statusCode === 504) return timeout;
      if (error.code === String(ErrorCodes.PAGE_TOO_LARGE)) {
        return AppError.badRequest("Ask for fewer rows or columns.", ErrorCodes.PAGE_TOO_LARGE);
      }
      if (error.statusCode === 404) {
        return AppError.notFound("Table unavailable. Check list_experiment_tables.");
      }
      if (error.statusCode === 400) {
        return AppError.badRequest(
          "Check the listed columns and filter values. Use contributor pseudonyms where shown.",
        );
      }
    }
    return AppError.internal("Could not read the experiment data. Try again later.");
  }
}
