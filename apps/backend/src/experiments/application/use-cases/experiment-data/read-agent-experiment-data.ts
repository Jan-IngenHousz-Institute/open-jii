import { HttpException, Injectable } from "@nestjs/common";
import type { z } from "zod";

import type { FlagUser } from "@repo/analytics";
import {
  MAX_MEASUREMENT_ROWS,
  zMeasurementColumnsInput,
  zMeasurementColumnsOutput,
  zMeasurementDistinctInput,
  zMeasurementDistinctOutput,
  zMeasurementQueryInput,
  zMeasurementQueryOutput,
} from "@repo/api/domains/experiment/data/bounded-measurements.schema";
import { WellKnownColumnTypes } from "@repo/api/domains/experiment/data/experiment-data.schema";
import type {
  ExperimentDataColumn,
  ExperimentDataJoin,
  ExperimentDataSource,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import {
  zListExperimentTablesToolOutput,
  zReadExperimentRowsToolOutput,
} from "@repo/api/domains/experiment/data/experiment-data.tools.schema";
import type { zReadExperimentRowsToolInput } from "@repo/api/domains/experiment/data/experiment-data.tools.schema";

import { CanAccessGuard } from "../../../../authorization/can-access.guard";
import { aggregationOutputName } from "../../../../common/modules/databricks/services/query-builder/aggregation-output";
import { ErrorCodes } from "../../../../common/utils/error-codes";
import { AppError, failure, success } from "../../../../common/utils/fp-utils";
import type { Result } from "../../../../common/utils/fp-utils";
import { privateRead } from "../../../../common/utils/private-read";
import { ExperimentDataSourceService } from "../../services/experiment-data-source.service";
import { GetDistinctColumnValuesUseCase } from "./get-distinct-column-values";
import { GetExperimentDataUseCase } from "./get-experiment-data/get-experiment-data";
import { GetExperimentTableColumnsUseCase } from "./get-experiment-table-columns";
import { GetExperimentTablesUseCase } from "./get-experiment-tables";
import type { TableMetadataDto } from "./get-experiment-tables";
import { measurementPage } from "./measurement-page";

const MAX_RESPONSE_BYTES = 1024 * 1024;
const READ_TIMEOUT_MS = 30_000;
const COLUMN_BATCH_SIZE = 3;
type ResolveUser = () => Promise<FlagUser>;
interface Scope {
  id: string;
  tableName: string;
  join?: ExperimentDataJoin;
}
type Query = Omit<z.infer<typeof zMeasurementQueryInput>, "columns"> & {
  columns?: string | string[];
};
interface ReadContext {
  user: FlagUser;
  source: ExperimentDataSource;
  signal: AbortSignal;
  tables: TableMetadataDto[];
  defaultSortColumn?: string;
}

function tableUnavailable() {
  return failure(AppError.notFound("Table unavailable. List the experiment tables again."));
}

function pageChanged() {
  return failure(AppError.conflict("The requested page changed. Read the table again."));
}

function timeout(listing = false) {
  return failure(
    AppError.timeout(
      listing
        ? "Listing tables timed out. Retry list_experiment_tables with the same experiment ID."
        : "The read timed out. Ask for fewer rows with a smaller pageSize.",
    ),
  );
}

function cancelled() {
  return failure(new AppError("The read was cancelled.", "READ_CANCELLED", 499));
}

function readFailed() {
  return failure(
    new AppError("Could not read the experiment data. Try again later.", "READ_FAILED", 502),
  );
}

function tooLarge(message = "Incomplete page. Request fewer rows or columns.") {
  return failure(new AppError(message, "PAGE_TOO_LARGE", 413));
}

// Never expose provider text, including errors raised while reading a column or join.
function providerFailure(error: AppError, listing = false) {
  if (error.statusCode === 404) return tableUnavailable();
  if (error.statusCode === 403) return failure(AppError.forbidden("Experiment unavailable."));
  if (error.statusCode === 409) return pageChanged();
  if (error.statusCode === 504) return timeout(listing);
  if (error.statusCode === 400) {
    if (error.code === String(ErrorCodes.PAGE_TOO_LARGE)) return tooLarge();
    if (error.code === "FLAGGED_READ_UNSUPPORTED")
      return failure(AppError.badRequest("Flag filtering requires the serving store."));
    if (error.code === "FLAGGED_READ_TOO_LARGE")
      return failure(AppError.badRequest("Too many flags for a single read."));
    return failure(AppError.badRequest("Check the listed columns, filters and page size."));
  }
  return readFailed();
}

function invalidInput() {
  return failure(
    AppError.badRequest(
      "Check the measurement input, including page and pageSize for rows or limit alone for aggregation. The maximum is 100.",
    ),
  );
}

function checkColumns(query: Query, columns: ExperimentDataColumn[]): Result<string[]> {
  const names = new Set(columns.map((column) => column.name));
  const contributors = new Set(
    columns
      .filter((c) => c.type_text === WellKnownColumnTypes.CONTRIBUTOR)
      .map((c) => c.name + ".id"),
  );
  const requested = query.columns;
  const exact = Array.isArray(requested);
  const selected = typeof requested === "string" ? requested.split(",") : (requested ?? []);
  if (
    !exact &&
    requested &&
    (selected.some((name) => name !== name.trim() && names.has(name)) ||
      columns.some(
        ({ name }) => name.includes(",") && ("," + requested + ",").includes("," + name + ","),
      ))
  ) {
    return failure(
      AppError.badRequest(
        "Use read_experiment_rows for exact column names containing commas or leading or trailing spaces.",
      ),
    );
  }
  const outputs = [
    ...(query.aggregation?.groupBy ?? []),
    ...(query.aggregation?.functions ?? []),
  ].map(aggregationOutputName);
  const required = [
    ...(exact ? selected : selected.map((name) => name.trim())),
    ...(query.aggregation?.groupBy ?? []).map((g) => g.column),
    ...(query.aggregation?.functions ?? []).flatMap((f) => [
      ...(f.column === "*" ? [] : [f.column]),
      f.secondColumn,
      f.orderColumn,
      f.partitionColumn,
    ]),
    // An aggregate alias is an output, never a source column or filter.
    query.orderBy && outputs.includes(query.orderBy) ? undefined : query.orderBy,
  ];
  if (
    required.some((name) => name !== undefined && !names.has(name)) ||
    query.filters?.some((f) => !names.has(f.column) && !contributors.has(f.column))
  ) {
    return failure(AppError.badRequest("Use only listed columns."));
  }
  if (new Set(outputs).size !== outputs.length)
    return failure(
      AppError.badRequest(
        "Aggregate output names collide. Choose a distinct alias for each output.",
      ),
    );
  return success(outputs);
}

@Injectable()
export class ReadAgentExperimentDataUseCase {
  constructor(
    private readonly access: CanAccessGuard,
    private readonly source: ExperimentDataSourceService,
    private readonly tables: GetExperimentTablesUseCase,
    private readonly schema: GetExperimentTableColumnsUseCase,
    private readonly rows: GetExperimentDataUseCase,
    private readonly distinctValues: GetDistinctColumnValuesUseCase,
  ) {}

  listTables(id: string, resolveUser: ResolveUser, caller: AbortSignal) {
    return this.read({ id }, resolveUser, caller, async ({ user, source, signal, tables }) => {
      const listed: z.infer<typeof zListExperimentTablesToolOutput>["tables"] = [];
      // Each cold schema lookup can issue its own warehouse query.
      for (let start = 0; start < tables.length; start += COLUMN_BATCH_SIZE) {
        signal.throwIfAborted();
        const batch = tables.slice(start, start + COLUMN_BATCH_SIZE);
        const descriptions = await Promise.all(
          batch.map((table) =>
            this.describe({ id, tableName: table.identifier }, user, source, true),
          ),
        );
        for (const [index, description] of descriptions.entries()) {
          if (description.isFailure()) return description;
          listed.push({ ...batch[index], ...description.value });
        }
      }
      return success(zListExperimentTablesToolOutput.parse({ tables: listed }));
    });
  }

  readRows(
    input: z.infer<typeof zReadExperimentRowsToolInput>,
    resolveUser: ResolveUser,
    caller: AbortSignal,
  ) {
    return this.read(input, resolveUser, caller, async (context) => {
      const result = await this.readPage(input, context);
      if (result.isFailure()) return result;
      const { data, ...page } = result.value;
      return success(
        zReadExperimentRowsToolOutput.parse({
          ...page,
          columns: data.columns,
          rows: data.rows,
        }),
      );
    });
  }

  async query(input: z.input<typeof zMeasurementQueryInput>, user: FlagUser, caller: AbortSignal) {
    const validation = zMeasurementQueryInput.safeParse(input);
    if (!validation.success) return invalidInput();
    const parsed = validation.data;
    return this.read(parsed, user, caller, (context) => this.readPage(parsed, context));
  }

  private async readPage(input: Query, { user, source, signal, defaultSortColumn }: ReadContext) {
    const { id, ...query } = input;
    let outputs: string[] = [];
    if (
      query.columns ||
      query.filters?.length ||
      query.aggregation ||
      query.orderBy ||
      query.join
    ) {
      const description = await this.describe(input, user, source);
      if (description.isFailure()) return description;
      signal.throwIfAborted();
      const checked = checkColumns(input, description.value.columns);
      if (checked.isFailure()) return checked;
      outputs = checked.value;
    }
    if (!query.aggregation && query.orderBy === undefined && defaultSortColumn) {
      query.orderBy = defaultSortColumn;
      query.orderDirection ??= "DESC";
    }
    const response = await this.rows.execute(id, user.id, query, source);
    if (response.isFailure()) return providerFailure(response.error);
    const results = response.value;
    const [table] = results;
    if (results.length !== 1 || !table.data || table.name !== query.tableName) return readFailed();
    const { data } = table;
    if (
      data.rows.length > (query.pageSize ?? query.limit ?? 0) ||
      (!query.aggregation && data.truncated)
    )
      return tooLarge();
    if (!query.aggregation && (table.page !== query.page || table.pageSize !== query.pageSize))
      return pageChanged();
    // Window functions retain raw columns. Duplicate names overwrite a cell
    // when the provider's positional rows are converted to records.
    const returned = new Set(data.columns.map(({ name }) => name));
    if (outputs.length && returned.size !== data.columns.length)
      return failure(
        AppError.badRequest(
          "Aggregate output names collide. Choose a distinct alias for each output.",
        ),
      );
    // A provider can strip an aggregate aliased to an auxiliary column.
    if (outputs.some((output) => !returned.has(output)))
      return failure(
        AppError.badRequest(
          "An aggregate output is missing from the result. Choose a distinct alias for each output.",
        ),
      );
    // Discard auxiliary cells. Exact-name requests also exclude any columns added by the provider.
    const selected = query.columns;
    const columns = Array.isArray(selected)
      ? data.columns.filter(({ name }) => selected.includes(name))
      : data.columns;
    const rows = data.rows.map((row) =>
      Object.fromEntries(columns.map(({ name }) => [name, row[name]])),
    );
    const page = query.aggregation ? success({}) : measurementPage(table, rows.length, query);
    if (page.isFailure()) return providerFailure(page.error);
    return success(
      zMeasurementQueryOutput.parse({
        ...table,
        ...page.value,
        data: { ...data, columns, rows },
      }),
    );
  }

  async columns(
    input: z.input<typeof zMeasurementColumnsInput>,
    user: FlagUser,
    signal: AbortSignal,
  ) {
    const validation = zMeasurementColumnsInput.safeParse(input);
    if (!validation.success) return invalidInput();
    const parsed = validation.data;
    return this.read(parsed, user, signal, ({ source }) => this.describe(parsed, user, source));
  }

  async distinct(
    input: z.input<typeof zMeasurementDistinctInput>,
    user: FlagUser,
    signal: AbortSignal,
  ) {
    const validation = zMeasurementDistinctInput.safeParse(input);
    if (!validation.success) return invalidInput();
    const parsed = validation.data;
    const { id, limit = MAX_MEASUREMENT_ROWS, ...query } = parsed;
    return this.read(parsed, user, signal, async ({ source, signal: active }) => {
      const description = await this.describe(parsed, user, source);
      if (description.isFailure()) return description;
      const { columns } = description.value;
      active.throwIfAborted();
      if (!columns.some((c) => c.name === query.column))
        return failure(AppError.badRequest("Use a listed column."));
      const result = await this.distinctValues.execute(id, user.id, { ...query, limit }, source);
      if (result.isFailure()) return providerFailure(result.error);
      if (result.value.values.length > limit) return tooLarge("Request fewer values.");
      return success(zMeasurementDistinctOutput.parse(result.value));
    });
  }

  private async describe(
    { id, tableName, join }: Scope,
    user: FlagUser,
    source: ExperimentDataSource,
    listing = false,
  ) {
    const response = await this.schema.execute(id, user.id, { tableName, join }, source);
    if (response.isFailure()) return providerFailure(response.error, listing);
    return success(zMeasurementColumnsOutput.parse(response.value));
  }

  private async read<T>(
    scope: Scope | { id: string },
    caller: FlagUser | ResolveUser,
    callerSignal: AbortSignal,
    run: (context: ReadContext) => Promise<Result<T>>,
  ): Promise<Result<T>> {
    if (callerSignal.aborted) return cancelled();
    const listing = !("tableName" in scope);
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), READ_TIMEOUT_MS);
    const signal = AbortSignal.any([callerSignal, deadline.signal]);
    const stop = () => (callerSignal.aborted ? cancelled() : timeout(listing));
    let onAbort: (() => void) | undefined;
    const interrupted = new Promise<Result<never>>((resolve) => {
      onAbort = () => resolve(stop());
      signal.addEventListener("abort", onAbort, { once: true });
    });
    try {
      return await Promise.race([
        interrupted,
        privateRead.run(signal, async () => {
          const user = typeof caller === "function" ? await caller() : caller;
          const authorize = async () => {
            signal.throwIfAborted();
            await this.access.decide(user.id, { resource: "experiment", action: "read" }, scope.id);
            signal.throwIfAborted();
          };
          await authorize();
          const result = await this.readAuthorized(scope, user, signal, run);
          if (result.isSuccess()) await authorize();
          return result;
        }),
      ]);
    } catch (error) {
      if (signal.aborted) return stop();
      // Only account resolution and the access guard run outside the provider boundary.
      if (error instanceof HttpException && [400, 401, 403, 404].includes(error.getStatus()))
        return failure(new AppError(error.message, "READ_ACCESS_DENIED", error.getStatus()));
      return readFailed();
    } finally {
      clearTimeout(timer);
      if (onAbort) signal.removeEventListener("abort", onAbort);
    }
  }

  private async readAuthorized<T>(
    scope: Scope | { id: string },
    user: FlagUser,
    signal: AbortSignal,
    run: (context: ReadContext) => Promise<Result<T>>,
  ): Promise<Result<T>> {
    try {
      const source = await this.source.sourceFor(user);
      const list = async () => {
        signal.throwIfAborted();
        const tables = await this.tables.execute(scope.id, user.id, source);
        signal.throwIfAborted();
        return tables;
      };
      const initial = await list();
      if (initial.isFailure()) return providerFailure(initial.error, !("tableName" in scope));
      const tables = initial.value;
      const names =
        "tableName" in scope
          ? [scope.tableName, ...(scope.join ? [scope.join.tableName] : [])]
          : [];
      const lookup = (listed: TableMetadataDto[], name: string) => {
        const matches = listed.filter((table) => table.identifier === name);
        return matches.length === 1 ? matches[0] : undefined;
      };
      // Rows may arrive between lookups. Only the identity and schema of each input must hold.
      const inputs: TableMetadataDto[] = [];
      for (const name of names) {
        const table = lookup(tables, name);
        if (!table) return tableUnavailable();
        inputs.push(table);
      }
      const revisions = inputs.map((table) => table.schemaRevision);
      const result = await run({
        user,
        signal,
        source,
        tables,
        defaultSortColumn: inputs[0]?.defaultSortColumn,
      });
      if (result.isFailure()) return result;
      signal.throwIfAborted();
      if ((await this.source.sourceFor(user)) !== source) return pageChanged();
      if (names.length) {
        const current = await list();
        if (current.isFailure()) return providerFailure(current.error);
        for (const [index, name] of names.entries()) {
          const table = lookup(current.value, name);
          if (!table) return tableUnavailable();
          if (table.schemaRevision !== revisions[index])
            return failure(AppError.conflict("Table schema changed. List the tables and retry."));
        }
      }
      if (Buffer.byteLength(JSON.stringify({ result: result.value })) > MAX_RESPONSE_BYTES)
        return tooLarge("The response exceeds 1 MiB. Narrow the request.");
      return result;
    } catch {
      return readFailed();
    }
  }
}
