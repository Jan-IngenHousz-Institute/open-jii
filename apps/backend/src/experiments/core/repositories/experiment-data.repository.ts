import { Injectable, Inject, Logger } from "@nestjs/common";

import type { ExperimentTimedLists } from "@repo/api/domains/experiment/data/experiment-data.schema";
import {
  takesWindow,
  DATA_QUERY_MAX_LIMIT,
  WellKnownColumnTypes,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import type {
  ExperimentDataFlagged,
  ExperimentDataJoin,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import {
  getColumnKind,
  isDecimalType,
  isNumericType,
} from "@repo/api/transforms/column-type-utils";
import { isJoinMatchColumn, joinedColumns } from "@repo/api/transforms/joined-columns";

import { keepsEveryRow } from "../../../common/modules/databricks/services/query-builder/expressions/aggregation";
import type {
  AggregationSpec,
  FilterCondition,
  QueryOrdering,
} from "../../../common/modules/databricks/services/query-builder/query-builder.types";
import type { FlattenedField } from "../../../common/modules/databricks/services/query-builder/schema/flattened-fields";
import { FlattenedFields } from "../../../common/modules/databricks/services/query-builder/schema/flattened-fields";
import { VariantSchema } from "../../../common/modules/databricks/services/query-builder/schema/variant-schema";
import type { SchemaData } from "../../../common/modules/databricks/services/sql/sql.types";
import { ErrorCodes } from "../../../common/utils/error-codes";
import { Result, success, failure, AppError, tryCatch } from "../../../common/utils/fp-utils";
import { privateRead } from "../../../common/utils/private-read";
import { AnnotationMergerService } from "../../application/services/annotation-merger.service";
import { ContributorAnonymizerService } from "../../application/services/contributor-anonymizer.service";
import { ExperimentDataSourceService } from "../../application/services/experiment-data-source.service";
import { ExperimentStoreReadsService } from "../../application/services/experiment-store-reads.service";
import {
  MACRO_TABLE_CONFIG,
  PAGE_TOO_LARGE_MESSAGE,
  STATIC_TABLE_CONFIG,
  UPLOAD_TABLE_CONFIG,
  VARIANT_COLUMN_SUFFIX,
} from "../models/experiment-data.model";
import type {
  ExperimentAsOfJoin,
  ExperimentDataSource,
  ExperimentQueryParams,
  ExperimentTableMetadata,
  ExperimentTableType,
  ExperimentViewColumn,
  FlaggedRows,
  SchemaDataDto,
  TableDataDto,
  VariantColumn,
} from "../models/experiment-data.model";
import { ExperimentDto } from "../models/experiment.model";
import { CACHE_PORT, SCHEMA_CACHE_PORT } from "../ports/cache.port";
import type { CachePort } from "../ports/cache.port";
import { DATABRICKS_PORT } from "../ports/databricks.port";
import type { DatabricksPort } from "../ports/databricks.port";
import type { ExperimentTableReads, TableQuery } from "../ports/experiment-table-reads.port";
import {
  READING_ORDER,
  READING_PARENT_TIME,
  READING_PARENT_X,
} from "../ports/experiment-table-reads.port";
import { STORE_QUERY_TOO_LARGE } from "../ports/serving-store.port";
import { restoreParentOrder, timedListRead } from "./timed-list-query";

type ReadMode =
  | "aggregation"
  | "filtered-page"
  | "filtered-page-late-payload"
  | "filtered-all"
  | "page"
  | "page-late-payload";

interface ReadTrace {
  experimentId: string;
  tableName: string;
  source: ExperimentDataSource;
  mode: ReadMode;
  startedAt: number;
  metadataMs: number;
  countMs?: number;
  latestRowAtMs?: number;
  idsMs?: number;
  dataMs?: number;
  annotationsMs?: number;
  droppedRows?: number;
}

/** One page of a table: what it shows, how it is narrowed and sorted, and where it starts. */
interface PageQuery {
  columns?: string[];
  filters?: FilterCondition[];
  ordering?: QueryOrdering;
  limit: number;
  offset: number;
}

/** A chart's read of a table: what it reads of the table, its sort, and where it stops. */
interface ChartRead {
  experimentId: string;
  tableName: string;
  experiment: ExperimentDto;
  join?: ExperimentDataJoin;
  shape: TableShape;
  read: ReadTrace;
  query: Pick<ExperimentQueryParams, "columns" | "filters" | "aggregation"> & {
    timedLists?: ExperimentTimedLists;
  };
  ordering?: QueryOrdering;
  ceiling: number;
}

/** A read's filters and sort once an anonymized experiment's contributors are behind pseudonyms. */
interface AnonymizedQuery {
  filters?: FilterCondition[];
  ordering?: QueryOrdering;
}

/**
 * Above this many rows a page is picked by id before its rows are read in full. The extra round
 * trip costs a second or two, while a single statement extracts the payload of every row before
 * its LIMIT, which costs more than that on tables of a few hundred thousand rows.
 */
const LATE_PAYLOAD_MIN_ROWS = 200_000;

/** A finished page waits for its newest row time, and the edge drops the client at 60 s. */
const LATEST_ROW_AT_DEADLINE_MS = 5_000;

/** How long a page read may have run and still wait for its newest row time. */
const PAGE_ANSWER_BUDGET_MS = 55_000;

/** The codes a store read fails with for its size alone, which the warehouse can still answer. */
const STORE_REFUSALS: ReadonlySet<string> = new Set([
  STORE_QUERY_TOO_LARGE,
  ErrorCodes.PAGE_TOO_LARGE,
]);

/** The row id every payload view carries. */
const ROW_ID = "id";

const ANNOTATIONS = "annotations";

/** What a read of one table flattens and hides, and the names its base columns hold. */
interface TableShape {
  source: ExperimentDataSource;
  columns?: SchemaDataDto["columns"];
  join?: ExperimentAsOfJoin;
  metadata: ExperimentTableMetadata;
  variants: { columnName: VariantColumn; schema: string; suffix: string }[];
  exceptColumns: string[];
  reservedColumns: string[];
  baseColumns?: string[];
  baseColumnTypes: ReadonlyMap<string, string>;
  /**
   * The column a read's phone annotations come from: the store's own annotations, the warehouse
   * view's payload_annotations, or none, as on an upload table. Annotations added later come from Postgres.
   */
  phoneAnnotationsFrom?: string;
  /** Every query of a flagged read keeps the same rows: those with a flag, or those without. */
  flagged?: FlaggedRows;
}

type RenamedColumns = Map<string, { name: string; source: VariantColumn }>;

@Injectable()
export class ExperimentDataRepository {
  private readonly logger = new Logger(ExperimentDataRepository.name);

  /**
   * Reads already running, keyed by their source and query. A second tab, a refetch or two charts
   * asking the same question join the running statement instead of queueing a copy behind it.
   */
  private readonly readsInFlight = new Map<string, Promise<Result<SchemaData>>>();

  constructor(
    @Inject(DATABRICKS_PORT) private readonly databricksPort: DatabricksPort,
    @Inject(CACHE_PORT) private readonly cachePort: CachePort,
    @Inject(SCHEMA_CACHE_PORT) private readonly schemaCache: CachePort,
    private readonly contributorAnonymizer: ContributorAnonymizerService,
    private readonly annotationMerger: AnnotationMergerService,
    private readonly dataSource: ExperimentDataSourceService,
    private readonly storeReads: ExperimentStoreReadsService,
  ) {}

  /**
   * Get table data. Behaviour depends on which fields the caller sets:
   *   - `aggregation`: one-page summary (page/pageSize ignored).
   *   - `filters`/`columns` + `page`+`pageSize`: paginated read with an
   *     explicit COUNT over the filtered set, so the table widget can
   *     keep navigating pages after a filter is applied.
   *   - `filters`/`columns` without `page`: all matching rows in one page
   *     (chart consumers that need the full series).
   *   - none of the above: plain paginated read using the cached row count.
   *
   * The two one-page reads stop at `limit`, or `DATA_QUERY_MAX_LIMIT` when it is omitted, and
   * say when they stopped short.
   */
  async getTableData(params: {
    experimentId: string;
    experiment: ExperimentDto;
    tableName: string;
    columns?: string[];
    filters?: FilterCondition[];
    aggregation?: AggregationSpec;
    timedLists?: ExperimentTimedLists;
    join?: ExperimentDataJoin;
    orderBy?: string;
    orderDirection?: "ASC" | "DESC";
    page?: number;
    pageSize?: number;
    limit?: number;
    flagged?: ExperimentDataFlagged;
    source: ExperimentDataSource;
  }): Promise<Result<TableDataDto[]>> {
    const {
      experimentId,
      experiment,
      tableName,
      columns,
      filters,
      aggregation,
      timedLists,
      join,
      orderBy,
      orderDirection = "ASC",
      page,
      pageSize,
      limit,
      flagged,
      source,
    } = params;

    const hasAggregation =
      (aggregation?.groupBy?.length ?? 0) > 0 || (aggregation?.functions?.length ?? 0) > 0;
    // A flag filter narrows the rows as a filter does, so the read counts them itself.
    const hasFilters = (filters?.length ?? 0) > 0 || flagged !== undefined;
    const hasColumns = timedLists !== undefined || join !== undefined || (columns?.length ?? 0) > 0;
    if (
      timedLists &&
      (hasAggregation || page !== undefined || pageSize !== undefined || !columns?.length)
    ) {
      return failure(
        AppError.badRequest("Timed list reads require columns and cannot be paged or aggregated"),
      );
    }
    const hasPaging = page !== undefined && pageSize !== undefined;
    const ceiling = limit ?? DATA_QUERY_MAX_LIMIT;
    const isUnflaggedChart =
      flagged === undefined && (hasAggregation || ((hasFilters || hasColumns) && !hasPaging));

    // Only the store's read builds the flag filter, so a read of a table, or a joined table, the
    // store does not hold is refused before any metadata is read.
    const readsInStore = (table: string) =>
      source === "store" && this.dataSource.readsFor(source).readsTable(table);
    const isFlaggedReadUnsupported =
      flagged !== undefined &&
      (!readsInStore(tableName) || (join !== undefined && !readsInStore(join.tableName)));
    if (isFlaggedReadUnsupported) {
      return this.flaggedReadUnsupported();
    }

    const read: ReadTrace = {
      experimentId,
      tableName,
      source,
      mode: "page",
      startedAt: performance.now(),
      metadataMs: 0,
    };

    const [shapeResult, metadataMs] = await this.measure(() =>
      isUnflaggedChart || join !== undefined
        ? this.listedShape(experimentId, tableName, source, join)
        : this.tableShape(experimentId, tableName, source),
    );
    read.metadataMs = metadataMs;

    if (shapeResult.isFailure()) {
      return shapeResult;
    }

    let shape = shapeResult.value;
    if (join) {
      const joined = await this.joinedShape(experimentId, tableName, shape, join);
      if (joined.isFailure()) return joined;
      shape = joined.value;
    }
    const isStoreRawByDevice =
      shape.source === "store" && this.groupsEveryRowByDevice(shape, aggregation);
    const isPastCap = shape.metadata.rowCount > ceiling;
    if (isStoreRawByDevice && isPastCap) {
      const warehouse = await this.warehouseShape(experimentId, tableName, join);
      if (warehouse.isFailure()) {
        return warehouse;
      }
      shape = warehouse.value;
    }
    read.source = shape.source;
    // A chart that moved to the warehouse above reads no flags there.
    if (flagged !== undefined && shape.source !== "store") {
      return this.flaggedReadUnsupported();
    }
    if (flagged !== undefined) {
      const flaggedRows = await this.storeReads.flaggedRows(
        experimentId,
        shape.metadata.identifier,
        flagged,
      );
      if (flaggedRows.isFailure()) {
        return flaggedRows;
      }
      shape = { ...shape, flagged: flaggedRows.value };
    }

    const anonymizedResult = await this.anonymizedQuery(experiment, tableName, shape.source, {
      columns,
      filters,
      aggregation,
      orderBy,
      orderDirection,
      join,
    });
    if (anonymizedResult.isFailure()) {
      return anonymizedResult;
    }

    const { filters: effectiveFilters, ordering } = anonymizedResult.value;

    // Aggregation summary: page/pageSize ignored.
    if (hasAggregation) {
      read.mode = "aggregation";
      return this.chartRead({
        experimentId,
        tableName,
        experiment,
        join,
        shape,
        read,
        query: { columns, filters: effectiveFilters, aggregation },
        ordering,
        ceiling,
      });
    }

    // Filters or column projection requested.
    if (hasFilters || hasColumns) {
      if (hasPaging) {
        read.mode = "filtered-page";
        const offset = (page - 1) * pageSize;

        // COUNT(*) over the unpaged filter query.
        const countSubqueryResult = await this.buildQuery(experimentId, shape, {
          columns,
          filters: effectiveFilters,
        });
        if (countSubqueryResult.isFailure()) {
          return countSubqueryResult;
        }
        const countQuery = this.reads(shape).countQuery(countSubqueryResult.value);

        const [[countResult, countMs], pageResult] = await Promise.all([
          this.measure(() => this.executeQuery(shape, countQuery)),
          this.pageData(experimentId, shape, read, {
            columns,
            filters: effectiveFilters,
            ordering,
            limit: pageSize,
            offset,
          }),
        ]);
        read.countMs = countMs;
        if (countResult.isFailure()) {
          return countResult;
        }
        if (pageResult.isFailure()) {
          return pageResult;
        }
        if (pageResult.value.truncated) {
          return this.pageTooLarge();
        }
        const [filled, latestRowAt] = await Promise.all([
          this.mergedAnnotations(read, shape, pageResult.value),
          this.latestRowAt(shape, read),
        ]);
        this.logRead(read, pageResult.value);
        if (filled.isFailure()) {
          return filled;
        }

        const totalRows = Number(countResult.value.rows[0]?.[0] ?? 0);
        return success([
          this.tablePage({
            tableName,
            experiment,
            shape,
            page,
            pageSize,
            rowCount: totalRows,
            data: filled.value,
            latestRowAt,
          }),
        ]);
      }

      // Chart-style: all matching rows in one page.
      read.mode = "filtered-all";
      return this.chartRead({
        experimentId,
        tableName,
        experiment,
        join,
        shape,
        read,
        query: { columns, filters: effectiveFilters, timedLists },
        ordering,
        ceiling,
      });
    }

    // Plain paginated read (no filters, no aggregation, no projection).
    const usedPage = page ?? 1;
    const usedPageSize = pageSize ?? 5;
    const offset = (usedPage - 1) * usedPageSize;
    const pageResult = await this.pageData(experimentId, shape, read, {
      ordering,
      limit: usedPageSize,
      offset,
    });
    if (pageResult.isFailure()) {
      return pageResult;
    }
    if (pageResult.value.truncated) {
      return this.pageTooLarge();
    }
    const [filled, latestRowAt] = await Promise.all([
      this.mergedAnnotations(read, shape, pageResult.value),
      this.latestRowAt(shape, read),
    ]);
    this.logRead(read, pageResult.value);
    if (filled.isFailure()) {
      return filled;
    }

    return success([
      this.tablePage({
        tableName,
        experiment,
        shape,
        page: usedPage,
        pageSize: usedPageSize,
        rowCount: shape.metadata.rowCount,
        data: filled.value,
        latestRowAt,
      }),
    ]);
  }

  /**
   * Distinct values for one column, capped at `limit`. NULLs are stripped
   * server-side so the picker doesn't surface a `(null)` entry.
   */
  async getDistinctColumnValues(params: {
    experimentId: string;
    experiment: ExperimentDto;
    tableName: string;
    column: string;
    limit: number;
    source: ExperimentDataSource;
    offset?: number;
  }): Promise<Result<{ values: (string | number)[]; truncated: boolean }>> {
    const { experimentId, experiment, tableName, column, limit, offset, source } = params;

    const shapeResult = await this.listedShape(experimentId, tableName, source);
    if (shapeResult.isFailure()) {
      return shapeResult;
    }

    const shape = shapeResult.value;
    const anonymizedResult = await this.anonymizedQuery(experiment, tableName, shape.source, {
      columns: [column],
      orderDirection: "ASC",
    });
    if (anonymizedResult.isFailure()) {
      return anonymizedResult;
    }
    const deviceColumn = column === "device" && shape.metadata.tableType !== "upload";
    if (!deviceColumn && (offset ?? 0) > 0) {
      return failure(AppError.badRequest("Offset paging is supported only for device columns"));
    }
    const queryResult = await (deviceColumn
      ? this.deviceValuesSql(experimentId, shape, limit, offset)
      : this.buildQuery(experimentId, shape, {
          columns: [column],
          distinct: true,
          ordering: { column, direction: "ASC" },
          limit: limit + 1,
          offset,
        }));
    if (queryResult.isFailure()) {
      return queryResult;
    }
    const dataResult = await this.executeQuery(shape, queryResult.value);
    if (dataResult.isFailure()) {
      return dataResult;
    }

    // Truncation is detected from the raw fetched count (query asked for
    // limit + 1): null/empty filtering below must not influence it. The
    // warehouse can also cut a result at its byte limit.
    const truncated = dataResult.value.rows.length > limit || dataResult.value.truncated;

    // SchemaData.rows is `(string | null)[][]`; single-column response means
    // each row is `[value]`. Drop nulls/blanks so the picker doesn't surface
    // a `(null)` entry.
    const raw = dataResult.value.rows
      .map((row) => row[0])
      .filter((v): v is string => v != null && v !== "");
    const trimmed = raw.slice(0, limit);

    // Coerce to a number only when the column's own type is numeric, so a
    // string column with numeric-looking codes (e.g. "007") keeps its form.
    const columnType = dataResult.value.columns[0]?.type_text;
    const isNumericColumn = isNumericType(columnType) || isDecimalType(columnType);
    const coerced: (string | number)[] = trimmed.map((v) => {
      if (!isNumericColumn) {
        return v;
      }
      const n = Number(v);
      return Number.isFinite(n) && v.trim() !== "" ? n : v;
    });

    const values = this.contributorAnonymizer.anonymizeDistinctValues(
      coerced,
      columnType,
      experiment,
    );

    return success({ values, truncated });
  }

  /**
   * The columns a read of the table returns. Columns only arrive or leave with a new schema
   * revision, so the answer is cached per revision and rows landing in the table do not re-run
   * the statement.
   */
  async getTableColumns(params: {
    experimentId: string;
    tableName: string;
    join?: ExperimentDataJoin;
    source: ExperimentDataSource;
  }): Promise<Result<SchemaDataDto["columns"]>> {
    const { experimentId, tableName, join, source } = params;
    if (join) {
      const shape = await this.listedShape(experimentId, tableName, source, join);
      if (shape.isFailure()) return shape;
      const joined = await this.joinedShape(experimentId, tableName, shape.value, join);
      if (joined.isFailure()) return joined;
      return success(joined.value.columns);
    }

    const shapeResult = await this.listedShape(experimentId, tableName, source);
    if (shapeResult.isFailure()) {
      return shapeResult;
    }

    const shape = shapeResult.value;
    const queryResult = await this.buildQuery(experimentId, shape, { limit: 1 });
    if (queryResult.isFailure()) {
      return queryResult;
    }

    const revision = shape.metadata.schemaRevision ?? "";
    const cacheKey = `table-columns:${shape.source}:${experimentId}:${tableName}:${revision}`;
    return tryCatch(async () => {
      const columns = await this.cachePort.tryCache(cacheKey, async () => {
        const dataResult = await this.executeQuery(shape, queryResult.value);
        if (dataResult.isFailure()) {
          throw dataResult.error;
        }
        return this.describeColumns(dataResult.value.columns, shape);
      });
      return columns ?? [];
    });
  }

  /**
   * Schemas, row count and newest row of every table in an experiment, as one snapshot cached on
   * this task that reads build their SQL from. A failed lookup is never stored, and callers sharing
   * the in-flight load all see the failure.
   */
  tablesMetadata(
    experimentId: string,
    source: ExperimentDataSource,
  ): Promise<Result<ExperimentTableMetadata[]>> {
    return tryCatch(async () => {
      const rows = await this.cachePort.tryCache(this.tablesMetadataKey(experimentId, source), () =>
        this.loadTablesMetadata(experimentId, source),
      );
      return rows ?? [];
    });
  }

  /** The snapshot the tables listing serves, reloaded on each call if the source lists cheaply. */
  listedTablesMetadata(
    experimentId: string,
    source: ExperimentDataSource,
  ): Promise<Result<ExperimentTableMetadata[]>> {
    if (!this.dataSource.readsFor(source).listsTablesAfresh) {
      return this.tablesMetadata(experimentId, source);
    }

    return tryCatch(() =>
      this.cachePort.refresh(this.tablesMetadataKey(experimentId, source), () =>
        this.loadTablesMetadata(experimentId, source),
      ),
    );
  }

  /**
   * The listing from a read that began after this call. A read already running may have taken its
   * snapshot before the change the caller saw, so a call that joined one reads once more after it.
   */
  async listTablesAfresh(
    experimentId: string,
    source: ExperimentDataSource,
  ): Promise<Result<ExperimentTableMetadata[]>> {
    if (!this.dataSource.readsFor(source).listsTablesAfresh) {
      return this.tablesMetadata(experimentId, source);
    }

    const key = this.tablesMetadataKey(experimentId, source);
    const ownRead = { hasStarted: false };
    const listing = await tryCatch(() =>
      this.cachePort.refresh(key, () => {
        ownRead.hasStarted = true;
        return this.loadTablesMetadata(experimentId, source);
      }),
    );
    if (ownRead.hasStarted) {
      return listing;
    }

    return tryCatch(() =>
      this.cachePort.refresh(key, () => this.loadTablesMetadata(experimentId, source)),
    );
  }

  private tablesMetadataKey(experimentId: string, source: ExperimentDataSource): string {
    return `table-metadata:${source}:${experimentId}`;
  }

  private async loadTablesMetadata(
    experimentId: string,
    source: ExperimentDataSource,
  ): Promise<ExperimentTableMetadata[]> {
    const result = await this.dataSource.readsFor(source).tablesMetadata(experimentId);
    if (result.isFailure()) {
      throw result.error;
    }
    return result.value;
  }

  private async tableMetadata(
    experimentId: string,
    tableName: string,
    source: ExperimentDataSource,
  ): Promise<Result<ExperimentTableMetadata[]>> {
    const result = await this.tablesMetadata(experimentId, source);
    if (result.isFailure()) {
      return result;
    }
    return success(result.value.filter((table) => table.identifier === tableName));
  }

  /**
   * Keep an anonymized experiment's contributors behind their pseudonyms. A read may name a
   * contributor column whole, since its cells are rewritten after the read; filter it by
   * `<column>.id`, compared as the pseudonym the picker sends; and sort by it, in the order of the
   * pseudonyms it shows. Any other field of it would return or match the real person, so the read
   * is refused. The column's type decides, so another struct's fields read as they are. An absent
   * `orderBy` or an empty string means no sort.
   */
  private async anonymizedQuery(
    experiment: ExperimentDto,
    tableName: string,
    source: ExperimentDataSource,
    query: {
      columns?: string[];
      filters?: FilterCondition[];
      aggregation?: AggregationSpec;
      orderBy?: string;
      orderDirection: "ASC" | "DESC";
      join?: ExperimentDataJoin;
    },
  ): Promise<Result<AnonymizedQuery>> {
    const { columns = [], filters, aggregation, orderBy, orderDirection: direction, join } = query;
    const ordering = orderBy ? { column: orderBy, direction } : undefined;
    const projected = [
      ...columns,
      ...(aggregation?.groupBy ?? []).map((group) => group.column),
      ...(aggregation?.functions ?? []).flatMap((fn) => [
        fn.column,
        ...(fn.secondColumn === undefined ? [] : [fn.secondColumn]),
        ...(fn.partitionColumn === undefined ? [] : [fn.partitionColumn]),
        ...(fn.orderColumn === undefined ? [] : [fn.orderColumn]),
      ]),
    ];
    const namesAColumn = projected.length > 0 || (filters?.length ?? 0) > 0 || Boolean(orderBy);
    if (!experiment.anonymizeContributors || !namesAColumn) {
      return success({ filters, ordering });
    }

    const columnsResult = await this.getTableColumns({
      experimentId: experiment.id,
      tableName,
      join,
      source,
    });
    if (columnsResult.isFailure()) {
      return columnsResult;
    }

    const referenceOf = (name: string) => this.contributorReference(name, columnsResult.value);
    const deviceOwner = (name: string) =>
      this.typedReference(
        name,
        columnsResult.value,
        WellKnownColumnTypes.DEVICE,
      )?.field?.toLowerCase() === "owner";
    const deviceOwnerRead = [
      ...projected,
      ...(filters ?? []).map((filter) => filter.column),
      ...(orderBy ? [orderBy] : []),
    ].find(deviceOwner);
    if (deviceOwnerRead !== undefined) {
      return failure(
        AppError.badRequest(
          `Contributors are anonymized in this experiment, so '${deviceOwnerRead}' cannot be read; ` +
            "a device's owner shows as the contributor pseudonym in the device column",
        ),
      );
    }

    const contributorOrder = aggregation?.functions?.find(
      (item) => item.orderColumn !== undefined && referenceOf(item.orderColumn) !== undefined,
    )?.orderColumn;
    if (contributorOrder !== undefined) return this.anonymizedRefusal(contributorOrder);

    const revealing = projected.find((name) => referenceOf(name)?.field !== undefined);
    if (revealing !== undefined) {
      return this.anonymizedRefusal(revealing);
    }

    const pseudonymFilters: FilterCondition[] = [];
    for (const filter of filters ?? []) {
      const reference = referenceOf(filter.column);
      if (reference === undefined) {
        pseudonymFilters.push(filter);
        continue;
      }
      if (reference.field !== "id") {
        return this.anonymizedRefusal(filter.column);
      }
      pseudonymFilters.push({ ...filter, contributorPseudonymSalt: experiment.id });
    }

    const effectiveFilters = filters === undefined ? undefined : pseudonymFilters;
    const sorted = ordering === undefined ? undefined : referenceOf(ordering.column);
    // With a join, a column named whole keeps its own order.
    const isJoinedColumn = join !== undefined && sorted?.field === undefined;
    if (ordering === undefined || sorted === undefined || isJoinedColumn) {
      return success({ filters: effectiveFilters, ordering });
    }
    const sortsByPseudonym =
      sorted.field === undefined || sorted.field === "id" || sorted.field === "name";
    if (!sortsByPseudonym) {
      return this.anonymizedRefusal(ordering.column);
    }

    return success({
      filters: effectiveFilters,
      ordering: {
        column: `${sorted.column}.id`,
        direction,
        mode: { kind: "pseudonym", salt: experiment.id },
      },
    });
  }

  /**
   * The contributor column a name reads and the field it reads of it, if it names one. The
   * warehouse resolves a name in any case, so a contributor column matches in any case too. A name
   * that is another column's own, such as a payload field with a dot in it, is that column, matched
   * exactly as the query builder matches it.
   */
  private contributorReference(
    name: string,
    columns: SchemaDataDto["columns"],
  ): { column: string; field?: string } | undefined {
    return this.typedReference(name, columns, WellKnownColumnTypes.CONTRIBUTOR);
  }

  private typedReference(
    name: string,
    columns: SchemaDataDto["columns"],
    type: string,
  ): { column: string; field?: string } | undefined {
    const columnNamed = (candidate: string) =>
      columns.find(
        (column) =>
          column.name.toLowerCase() === candidate.toLowerCase() && column.type_text === type,
      )?.name;

    const whole = columnNamed(name);
    if (whole !== undefined) {
      return { column: whole };
    }
    if (columns.some((column) => column.name === name)) {
      return undefined;
    }

    const dot = name.indexOf(".");
    const column = dot === -1 ? undefined : columnNamed(name.slice(0, dot));
    return column === undefined ? undefined : { column, field: name.slice(dot + 1) };
  }

  private warehouseFilterColumnType(shape: TableShape, column: string): string | undefined {
    const name = column.toLowerCase();
    const typeOf = (candidate: string) =>
      shape.columns?.find(({ name }) => name.toLowerCase() === candidate)?.type_text ??
      shape.baseColumnTypes.get(candidate);

    const type = typeOf(name);
    if (type !== undefined) return type;

    const dot = name.lastIndexOf(".");
    if (dot === -1) return undefined;
    const field = name.slice(dot + 1);
    const parentType = this.warehouseFilterColumnType(shape, name.slice(0, dot));
    return parentType === undefined
      ? undefined
      : VariantSchema.topLevelFields(parentType).find(({ name }) => name.toLowerCase() === field)
          ?.type;
  }

  private anonymizedRefusal(name: string): Result<never> {
    return failure(
      AppError.badRequest(
        `Contributors are anonymized in this experiment, so '${name}' cannot be read; ` +
          "filter a contributor column by its '.id' with the pseudonyms the table shows",
      ),
    );
  }

  /**
   * The table's metadata, what a read of it flattens and hides, and the names its base columns
   * hold. The view's columns also tell platform reads whether client_id is available
   * for device labels. Flattened payload fields reserve only visible base names.
   */
  private async tableShape(
    experimentId: string,
    tableName: string,
    requestedSource: ExperimentDataSource,
  ): Promise<Result<TableShape>> {
    const source = this.dataSource.readsFor(requestedSource).readsTable(tableName)
      ? requestedSource
      : "warehouse";
    const metadataResult = await this.tableMetadata(experimentId, tableName, source);
    if (metadataResult.isFailure()) {
      return metadataResult;
    }
    if (metadataResult.value.length === 0) {
      return failure(AppError.notFound(`Table '${tableName}' not found in experiment`));
    }

    const metadata = metadataResult.value[0];
    const {
      identifier,
      tableType,
      macroSchema,
      questionsSchema,
      customMetadataSchema,
      uploadSchema,
    } = metadata;

    const config = (() => {
      if (tableType === "macro") {
        return MACRO_TABLE_CONFIG;
      }
      if (tableType === "upload") {
        return UPLOAD_TABLE_CONFIG;
      }
      return STATIC_TABLE_CONFIG[identifier];
    })();

    if (!config) {
      return failure(
        AppError.internal(
          `No table configuration found for static table '${identifier}'`,
          "UNKNOWN_TABLE_CONFIG",
        ),
      );
    }

    const exceptColumns = [...config.exceptColumns];
    const variants: TableShape["variants"] = [];
    const phoneAnnotationsFrom = source === "store" ? ANNOTATIONS : config.phoneAnnotationsColumn;

    if (config.variantColumns.includes("macro_output")) {
      if (macroSchema) {
        variants.push({
          columnName: "macro_output",
          schema: macroSchema,
          suffix: VARIANT_COLUMN_SUFFIX.macro_output,
        });
      } else {
        exceptColumns.push("macro_output");
      }
    }

    if (config.variantColumns.includes("questions_data")) {
      if (questionsSchema) {
        variants.push({
          columnName: "questions_data",
          schema: questionsSchema,
          suffix: VARIANT_COLUMN_SUFFIX.questions_data,
        });
      } else {
        exceptColumns.push("questions_data");
      }
    }

    if (config.variantColumns.includes("custom_metadata")) {
      if (customMetadataSchema) {
        variants.push({
          columnName: "custom_metadata",
          schema: customMetadataSchema,
          suffix: VARIANT_COLUMN_SUFFIX.custom_metadata,
        });
      } else {
        exceptColumns.push("custom_metadata");
      }
    }

    if (config.variantColumns.includes("uploaded_data")) {
      if (uploadSchema) {
        variants.push({
          columnName: "uploaded_data",
          schema: uploadSchema,
          suffix: VARIANT_COLUMN_SUFFIX.uploaded_data,
        });
      } else {
        exceptColumns.push("uploaded_data");
      }
    }

    const viewColumnsResult = await this.viewColumns(source, tableType, identifier);
    if (viewColumnsResult.isFailure()) {
      return viewColumnsResult;
    }

    const baseColumns = viewColumnsResult.value.map(({ name }) => name);
    const deviceClientIdAvailable = baseColumns.includes("client_id");
    if (!deviceClientIdAvailable && exceptColumns.includes("client_id")) {
      exceptColumns.splice(exceptColumns.indexOf("client_id"), 1);
    }
    const hidden = new Set<string>([...config.variantColumns, ...exceptColumns]);
    // The store has no column of the phone's annotations, but holds its name as the warehouse view
    // does, so a payload field named like it reads under the same name from either.
    const named = new Set(baseColumns);
    const phoneColumn = config.phoneAnnotationsColumn;
    if (source === "store" && phoneColumn !== undefined) {
      named.add(phoneColumn);
    }
    const reservedColumns =
      variants.length > 0 ? [...named].filter((column) => !hidden.has(column)) : [];
    return success({
      source,
      metadata,
      variants,
      exceptColumns,
      reservedColumns,
      baseColumns,
      baseColumnTypes: new Map(
        viewColumnsResult.value.map(({ name, type }) => [name.toLowerCase(), type]),
      ),
      phoneAnnotationsFrom,
    });
  }

  /**
   * A table's shape where the store has not received it, or the table it matches by time, such as
   * an upload the feed has not delivered: from the warehouse rather than no table. A chart, a joined
   * read, a column lookup and a column's distinct values read so; a page of one table keeps to its
   * source's listing.
   */
  private async listedShape(
    experimentId: string,
    tableName: string,
    source: ExperimentDataSource,
    join?: ExperimentDataJoin,
  ): Promise<Result<TableShape>> {
    if (source !== "store") {
      return this.tableShape(experimentId, tableName, source);
    }
    const listing = await this.tablesMetadata(experimentId, source);
    if (listing.isFailure()) {
      return listing;
    }

    const listed = new Set(listing.value.map(({ identifier }) => identifier));
    const tables = join === undefined ? [tableName] : [tableName, join.tableName];
    const isEveryTableListed = tables.every((table) => listed.has(table));
    return this.tableShape(experimentId, tableName, isEveryTableListed ? source : "warehouse");
  }

  /** A view's columns change only when it is redefined, so they come from the long-lived cache. */
  private viewColumns(
    source: ExperimentDataSource,
    tableType: ExperimentTableType,
    identifier: string,
  ): Promise<Result<ExperimentViewColumn[]>> {
    // Macro and upload tables each read one shared view; every static table has its own.
    const view = tableType === "static" ? `static:${identifier}` : tableType;
    return tryCatch(async () => {
      const columns = await this.schemaCache.tryCache(
        `view-column-types:${source}:${view}`,
        async () => {
          const result = await this.dataSource.readsFor(source).viewColumns(tableType, identifier);
          if (result.isFailure()) {
            throw result.error;
          }
          return result.value;
        },
      );
      return columns ?? [];
    });
  }

  private async joinedShape(
    experimentId: string,
    tableName: string,
    shape: TableShape,
    join: ExperimentDataJoin,
  ): Promise<Result<TableShape & { columns: SchemaDataDto["columns"] }>> {
    if (join.tableName === tableName)
      return failure(AppError.badRequest("Choose a different second table"));
    // Both tables read from one source; a table the store lacks takes the join to the warehouse.
    const secondary = await this.tableShape(experimentId, join.tableName, shape.source);
    if (secondary.isFailure()) return secondary;
    if (secondary.value.source !== shape.source) {
      const warehouse = await this.tableShape(experimentId, tableName, "warehouse");
      if (warehouse.isFailure()) return warehouse;
      return this.joinedShape(experimentId, tableName, warehouse.value, join);
    }
    const primaryColumns = await this.getTableColumns({
      experimentId,
      tableName,
      source: shape.source,
    });
    if (primaryColumns.isFailure()) return primaryColumns;
    const secondaryColumns = await this.getTableColumns({
      experimentId,
      tableName: join.tableName,
      source: shape.source,
    });
    if (secondaryColumns.isFailure()) return secondaryColumns;
    const left = primaryColumns.value;
    const right = secondaryColumns.value;
    const matchLeft = left.find((c) => c.name === join.matchColumn);
    const matchRight = right.find((c) => c.name === join.matchColumn);
    if (
      !matchLeft ||
      !matchRight ||
      !isJoinMatchColumn(matchLeft) ||
      matchLeft.type_text.toUpperCase() !== matchRight.type_text.toUpperCase()
    ) {
      return failure(AppError.badRequest("Match columns must have the same scalar type"));
    }
    const primaryTime = left.find((c) => c.name === join.primaryTimeColumn);
    const secondaryTime = right.find((c) => c.name === join.secondaryTimeColumn);
    if (!primaryTime || !secondaryTime) {
      return failure(AppError.badRequest("Choose a timestamp or date column on each table"));
    }
    if (
      [primaryTime, secondaryTime].some(
        (c) => getColumnKind(c.type_text.toUpperCase()) !== "temporal",
      )
    ) {
      return failure(AppError.badRequest("Choose a timestamp or date column on each table"));
    }
    if ([left, right].some((columns) => !columns.some((c) => c.name === "id"))) {
      return failure(AppError.badRequest("Time matching requires row ids"));
    }
    const resolved = joinedColumns(left, right, join.tableName);
    const { metadata, variants, exceptColumns, reservedColumns } = secondary.value;
    return success({
      ...shape,
      columns: [...left, ...resolved],
      join: {
        ...join,
        primaryTimeType: primaryTime.type_text,
        secondaryTimeType: secondaryTime.type_text,
        primaryColumns: left.map((c) => c.name),
        secondaryColumns: resolved.map((c) => ({ name: c.sourceTable.columnName, alias: c.name })),
        secondary: {
          baseColumns: secondary.value.baseColumns,
          tableName: metadata.identifier,
          tableType: metadata.tableType,
          variants,
          exceptColumns,
          reservedColumns,
        },
      },
    });
  }

  /**
   * Whether a chart groups by a whole device, its own table's or a matched table's, and a raw x,
   * which leaves about one group per row. The store takes past 10 s on that over tens of millions
   * of rows, so a table past the cap reads it from the warehouse.
   */
  private groupsEveryRowByDevice(shape: TableShape, aggregation?: AggregationSpec): boolean {
    const isDevice = (column: string) => {
      if (column === "device") {
        return shape.metadata.tableType !== "upload";
      }
      const matched = shape.columns?.find(({ name }) => name === column)?.sourceTable;
      return matched?.columnName === "device" && shape.join?.secondary.tableType !== "upload";
    };
    const groups = aggregation?.groupBy ?? [];
    const hasDevice = groups.some(({ column }) => isDevice(column));
    const hasRawX = groups.some(
      ({ column, timeBucket, widthBucket }) =>
        !isDevice(column) && timeBucket === undefined && widthBucket === undefined,
    );
    return hasDevice && hasRawX;
  }

  /**
   * A chart's rows, from the warehouse where its statement or its count would pass the store's
   * limit on a query's size, as one that lists thousands of registered devices can, or where its
   * rows would pass the store's guard on a result, which the store holds whole before it sends any
   * row. The warehouse sends the rows that fit its own limit and counts the rest.
   */
  private async chartRead(chart: ChartRead): Promise<Result<TableDataDto[]>> {
    const result = await this.chartData(chart);
    // Only the store reads flags, so a flagged chart keeps the store's refusal.
    const isTooLargeForStore =
      result.isFailure() &&
      chart.shape.source === "store" &&
      chart.shape.flagged === undefined &&
      STORE_REFUSALS.has(result.error.code);
    if (!isTooLargeForStore) {
      return result;
    }

    const warehouse = await this.warehouseShape(chart.experimentId, chart.tableName, chart.join);
    if (warehouse.isFailure()) {
      return warehouse;
    }
    chart.read.source = warehouse.value.source;
    return this.chartData({ ...chart, shape: warehouse.value });
  }

  /** The rows up to the ceiling, and where they pass it their count, which reads the same rows. */
  private async chartData({
    experimentId,
    tableName,
    experiment,
    shape,
    read,
    query,
    ordering,
    ceiling,
  }: ChartRead): Promise<Result<TableDataDto[]>> {
    const build = async (limit?: number): Promise<Result<TableQuery>> => {
      if (!query.timedLists) {
        return this.buildQuery(experimentId, shape, {
          ...query,
          ordering,
          limit,
          isChartRead: true,
        });
      }
      // Equal times need a stable parent even when no shared X was chosen.
      // An explicit X sorts first, with rowOrdering adding the id for ties.
      const x =
        ordering && !query.timedLists.columns.includes(ordering.column) ? ordering : undefined;
      const parentOrder =
        x ?? (shape.baseColumns?.includes(ROW_ID) ? { column: ROW_ID } : undefined);
      const sort =
        limit !== undefined && parentOrder
          ? this.rowOrdering(shape, { ...parentOrder, projectKeysAs: READING_ORDER })
          : undefined;
      // Expansion must pass the phone annotations through to the merger, which
      // replaces the warehouse cell and removes the private column.
      const columns = [...new Set(this.withPhoneAnnotations(shape, query.columns))];
      const built = await this.buildQuery(experimentId, shape, {
        ...query,
        columns,
        ordering: sort,
        isChartRead: true,
      });
      if (built.isFailure()) return built;
      const metadata = shape.columns
        ? success(shape.columns)
        : await this.getTableColumns({ experimentId, tableName, source: shape.source });
      if (metadata.isFailure()) return metadata;
      const plan = timedListRead(
        columns,
        query.timedLists,
        metadata.value,
        limit,
        sort,
        x !== undefined,
      );
      return plan.isFailure()
        ? plan
        : success(this.reads(shape).timedListsQuery(built.value, plan.value));
    };
    const queryResult = await build(ceiling + 1);
    if (queryResult.isFailure()) {
      return queryResult;
    }

    // Windows alone keep every row they read, and a running total cannot run without the sort a
    // count leaves out, so the rows it reads are counted instead.
    const isRowCount = query.aggregation !== undefined && keepsEveryRow(query.aggregation);
    const counted = isRowCount ? { columns: query.columns, filters: query.filters } : query;
    return this.getFullTableData({
      tableName,
      experiment,
      shape,
      query: queryResult.value,
      countQuery: () =>
        query.timedLists
          ? build()
          : this.countQuery(experimentId, shape, { ...counted, isChartRead: true }),
      newestFirst: query.timedLists !== undefined,
      parentOrder: query.timedLists?.includeRows ? this.rowOrdering(shape, ordering) : undefined,
      ceiling,
      read,
    });
  }

  private async warehouseShape(
    experimentId: string,
    tableName: string,
    join?: ExperimentDataJoin,
  ): Promise<Result<TableShape>> {
    const shape = await this.tableShape(experimentId, tableName, "warehouse");
    if (shape.isFailure() || join === undefined) {
      return shape;
    }
    return this.joinedShape(experimentId, tableName, shape.value, join);
  }

  private reads(shape: TableShape): ExperimentTableReads {
    return this.dataSource.readsFor(shape.source);
  }

  private rowOrdering(shape: TableShape, ordering?: QueryOrdering): QueryOrdering | undefined {
    if (!ordering) return undefined;
    const rowId =
      ordering.column !== ROW_ID && shape.baseColumns?.includes(ROW_ID) ? ROW_ID : undefined;
    const questionType = !ordering.mode ? this.questionType(shape, ordering.column) : undefined;
    if (questionType === "STRING" || questionType === "DOUBLE") {
      return {
        ...ordering,
        rowId,
        mode: { kind: questionType === "STRING" ? "numericString" : "number" },
      };
    }
    return { ...ordering, rowId };
  }

  private async buildQuery(
    experimentId: string,
    shape: TableShape,
    options: Pick<
      ExperimentQueryParams,
      | "columns"
      | "filters"
      | "aggregation"
      | "distinct"
      | "ordering"
      | "limit"
      | "offset"
      | "isChartRead"
    > = {},
  ): Promise<Result<TableQuery>> {
    const { filters, aggregation, distinct, ordering, limit, offset, isChartRead } = options;
    const { metadata, variants, exceptColumns, reservedColumns } = shape;
    // Only a read of rows is merged, so only it needs the phone's annotations beside the column.
    const readsRows = !distinct && aggregation === undefined;
    const columns = readsRows ? this.withPhoneAnnotations(shape, options.columns) : options.columns;

    const effectiveOrdering = this.rowOrdering(shape, ordering);
    let effectiveAggregation = aggregation;
    if (aggregation?.functions?.some((item) => takesWindow(item.function))) {
      const columnsResult = shape.columns
        ? success(shape.columns)
        : await this.getTableColumns({
            experimentId,
            tableName: metadata.identifier,
            source: shape.source,
          });
      if (columnsResult.isFailure()) return columnsResult;
      const tableColumns = columnsResult.value;
      effectiveAggregation = {
        ...aggregation,
        functions: aggregation.functions.map((item) => ({
          ...item,
          ...(item.function === "change_from_previous"
            ? {
                valueType: tableColumns.find(
                  (column) => column.name.toLowerCase() === item.column.toLowerCase(),
                )?.type_text,
              }
            : {}),
          ...(takesWindow(item.function)
            ? {
                tieBreaker: tableColumns.some((column) => column.name === ROW_ID)
                  ? ROW_ID
                  : undefined,
              }
            : {}),
        })),
      };
    }

    const effectiveFilters =
      shape.source === "warehouse"
        ? filters?.map((filter) =>
            filter.operator === "not_in"
              ? {
                  ...filter,
                  columnType: this.warehouseFilterColumnType(shape, filter.column),
                }
              : filter,
          )
        : filters;

    return this.reads(shape).buildQuery({
      join: shape.join,
      tableName: metadata.identifier,
      tableType: metadata.tableType,
      experimentId,
      columns,
      variants: variants.length > 0 ? variants : undefined,
      reservedColumns: reservedColumns.length > 0 ? reservedColumns : undefined,
      baseColumns: shape.baseColumns,
      exceptColumns: exceptColumns.length > 0 ? exceptColumns : undefined,
      filters: effectiveFilters,
      aggregation: effectiveAggregation,
      distinct,
      ordering: effectiveOrdering,
      limit,
      offset,
      flagged: shape.flagged,
      isChartRead,
    });
  }

  private questionType(shape: TableShape, columnName: string): string | undefined {
    return this.flattenedFields(shape)
      .find(({ key, column }) => key === columnName && column === "questions_data")
      ?.field.type.toUpperCase();
  }

  private flattenedFields(shape: TableShape): FlattenedField<VariantColumn>[] {
    return FlattenedFields.resolve(
      shape.reservedColumns,
      shape.variants.map(({ columnName, schema, suffix }) => ({
        column: columnName,
        schema,
        suffix,
      })),
    );
  }

  /** Result columns a name clash renamed, keyed by the name they read as. */
  private renamedColumns(shape: TableShape): RenamedColumns {
    const renamed = this.flattenedFields(shape).filter(({ key, field }) => key !== field.name);
    return new Map(
      renamed.map(({ key, column, field }) => [key, { name: field.name, source: column }]),
    );
  }

  private executeQuery(shape: TableShape, query: TableQuery): Promise<Result<SchemaData>> {
    // A caller's deadline must not cancel an identical read for another caller.
    if (privateRead.getStore()) return this.runQuery(shape, query);
    const key = `${shape.source}:${JSON.stringify(query)}`;
    const running = this.readsInFlight.get(key);
    if (running !== undefined) {
      return running;
    }

    const read = this.runQuery(shape, query).finally(() => this.readsInFlight.delete(key));
    this.readsInFlight.set(key, read);
    return read;
  }

  /**
   * Execute a generated SQL; on failure log the SQL too, since errors like
   * `UNRESOLVED_COLUMN` depend on the exact compiled query.
   */
  private async runQuery(shape: TableShape, query: TableQuery): Promise<Result<SchemaData>> {
    const dataResult = await this.reads(shape).runQuery(query);
    if (dataResult.isFailure()) {
      this.logger.error({
        msg: "Experiment data query failed",
        source: shape.source,
        sql: query.sql,
        error: dataResult.error.message,
      });
    }
    return dataResult;
  }

  /**
   * One page of every matching row, up to `ceiling`. The query asks for one row more than the
   * ceiling, so an extra row means the read stopped short, as does a result cut at its byte limit.
   * Only then is the full count needed: a read that carries its total holds it already, and for any
   * other a count is built and read.
   */
  private async getFullTableData(params: {
    tableName: string;
    experiment: ExperimentDto;
    shape: TableShape;
    query: TableQuery;
    countQuery: () => Promise<Result<TableQuery>>;
    newestFirst: boolean;
    parentOrder?: QueryOrdering;
    ceiling: number;
    read: ReadTrace;
  }): Promise<Result<TableDataDto[]>> {
    const { tableName, experiment, shape, query, countQuery, ceiling, read } = params;

    const [dataResult, dataMs] = await this.measure(() => this.executeQuery(shape, query));
    read.dataMs = dataMs;
    if (dataResult.isFailure()) {
      return dataResult;
    }

    const rows = dataResult.value.rows.slice(0, ceiling);
    // The engine and the byte guard both keep a prefix. Restore chart order only after both cuts.
    if (params.newestFirst) rows.reverse();
    const truncated = dataResult.value.rows.length > ceiling || dataResult.value.truncated;

    const carriesTotal = query.carriesTotal === true;
    const total = carriesTotal ? dataResult.value.totalRows : rows.length;
    const totalResult =
      truncated && !carriesTotal ? await this.countRows(shape, countQuery, read) : success(total);
    if (totalResult.isFailure()) {
      return totalResult;
    }

    const data: SchemaData = { ...dataResult.value, rows, totalRows: totalResult.value, truncated };
    if (params.parentOrder) {
      const last = data.columns.at(-1)?.name;
      const parentKey = [READING_PARENT_X, READING_PARENT_TIME].find((name) => name === last);
      restoreParentOrder(
        rows,
        data.columns,
        parentKey ? { ...params.parentOrder, column: parentKey } : params.parentOrder,
      );
      if (parentKey) {
        // Other callers may share the same in-flight query's columns and row arrays.
        data.columns = data.columns.slice(0, -1);
        data.rows = rows.map((row) => row.slice(0, -1));
      }
    }
    const filled = await this.mergedAnnotations(read, shape, data);
    this.logRead(read, data);
    if (filled.isFailure()) {
      return filled;
    }

    return success([
      {
        name: tableName,
        catalog_name: experiment.name,
        schema_name: this.databricksPort.CENTRUM_SCHEMA_NAME,
        data: this.transformSchemaData(filled.value, experiment, shape),
        page: 1,
        pageSize: rows.length,
        totalRows: data.totalRows,
        totalPages: 1,
      },
    ]);
  }

  private async deviceValuesSql(
    experimentId: string,
    shape: TableShape,
    limit: number,
    offset = 0,
  ): Promise<Result<TableQuery>> {
    const projected = await this.buildQuery(experimentId, shape, {
      columns: ["device.serial_number"],
    });
    if (projected.isFailure()) {
      return projected;
    }
    return success(this.reads(shape).deviceLabelsQuery(projected.value, limit + 1, offset));
  }

  private async countQuery(
    experimentId: string,
    shape: TableShape,
    options: Pick<ExperimentQueryParams, "columns" | "filters" | "aggregation" | "isChartRead">,
  ): Promise<Result<TableQuery>> {
    const subquery = await this.buildQuery(experimentId, shape, options);
    return subquery.isFailure() ? subquery : success(this.reads(shape).countQuery(subquery.value));
  }

  private async countRows(
    shape: TableShape,
    countQuery: () => Promise<Result<TableQuery>>,
    read: ReadTrace,
  ): Promise<Result<number>> {
    const query = await countQuery();
    if (query.isFailure()) {
      return query;
    }
    const [countResult, countMs] = await this.measure(() => this.executeQuery(shape, query.value));
    read.countMs = countMs;
    if (countResult.isFailure()) {
      return countResult;
    }
    return success(Number(countResult.value.rows[0]?.[0] ?? 0));
  }

  /**
   * The table's newest row time, read once its page has returned, so no row in the page is newer.
   * A batch that lands between the two reads is counted though the page lacks it. A failure, or no
   * answer by its deadline, leaves it unknown rather than failing or holding the page, and so does
   * a page that has used up its own time.
   */
  private async latestRowAt(shape: TableShape, read: ReadTrace): Promise<string | null> {
    const { tableType, identifier } = shape.metadata;
    const timeLeftMs = PAGE_ANSWER_BUDGET_MS - (performance.now() - read.startedAt);
    const hasNoTimeLeft = timeLeftMs <= 0;
    if (hasNoTimeLeft) {
      return null;
    }

    const [result, latestRowAtMs] = await this.measure(() =>
      this.readWithin(Math.min(LATEST_ROW_AT_DEADLINE_MS, timeLeftMs), (signal) =>
        this.reads(shape).latestRowAt(read.experimentId, tableType, identifier, signal),
      ),
    );
    read.latestRowAtMs = latestRowAtMs;
    if (result.isFailure()) {
      this.logger.warn({
        msg: "Could not read the table's newest row time; the page carries none",
        operation: "getTableData",
        experimentId: read.experimentId,
        tableName: read.tableName,
        source: shape.source,
        errorCode: result.error.code,
      });
      return null;
    }
    return result.value;
  }

  /** The read's answer, or a failure once it passes its deadline, when its signal aborts. */
  private async readWithin<T>(
    deadlineMs: number,
    read: (signal: AbortSignal) => Promise<Result<T>>,
  ): Promise<Result<T>> {
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), deadlineMs);
    const overdue = new Promise<Result<T>>((resolve) => {
      deadline.signal.addEventListener("abort", () => {
        resolve(failure(AppError.timeout(`The read did not answer within ${deadlineMs} ms`)));
      });
    });
    try {
      return await Promise.race([read(deadline.signal), overdue]);
    } finally {
      clearTimeout(timer);
      deadline.abort();
    }
  }

  /**
   * One page of rows. On a large table the page is first picked by row id over only the columns
   * its filters and sort need, and just those rows are then read in full, because one statement
   * would extract the payload of every row before its LIMIT. A page that picks no ids is read as
   * one statement, so an empty page still carries the table's columns.
   */
  private async pageData(
    experimentId: string,
    shape: TableShape,
    read: ReadTrace,
    page: PageQuery,
  ): Promise<Result<SchemaData>> {
    if (!this.readsPayloadLate(shape, page.columns)) {
      return this.singleStatementPage(experimentId, shape, read, page);
    }

    const idsQuery = await this.buildQuery(experimentId, shape, { ...page, columns: [ROW_ID] });
    if (idsQuery.isFailure()) {
      return idsQuery;
    }

    const [idsResult, idsMs] = await this.measure(() => this.executeQuery(shape, idsQuery.value));
    read.idsMs = idsMs;
    if (idsResult.isFailure()) {
      return idsResult;
    }

    // Basic measurement reads use page length to decide whether to continue.
    const requireCompletePage = !!privateRead.getStore();
    if (requireCompletePage && idsResult.value.truncated) return this.pageTooLarge();
    const ids = idsResult.value.rows.flatMap(([id]) => (id === null ? [] : [id]));
    if (
      requireCompletePage &&
      (ids.length !== idsResult.value.rows.length || ids.some((id) => !id))
    )
      return failure(AppError.conflict("Page contains a missing row ID"));
    const uniqueIds = new Set(ids);
    if (ids.length === 0 || (requireCompletePage && uniqueIds.size !== ids.length)) {
      return this.singleStatementPage(experimentId, shape, read, page);
    }

    read.mode = read.mode === "filtered-page" ? "filtered-page-late-payload" : "page-late-payload";
    // Ids go as strings: a quoted literal compares exactly against an INT or BIGINT id, and upload
    // ids pass 2^53, which a JavaScript number cannot hold.
    const rowsQuery = await this.buildQuery(experimentId, shape, {
      columns: page.columns,
      filters: [{ column: ROW_ID, operator: "in", value: [...uniqueIds] }],
    });
    if (rowsQuery.isFailure()) {
      return rowsQuery;
    }

    const [rowsResult, dataMs] = await this.measure(() =>
      this.executeQuery(shape, rowsQuery.value),
    );
    read.dataMs = dataMs;
    if (rowsResult.isFailure()) {
      return rowsResult;
    }

    // The payload lookup omits the page predicate. With extra matches, ID alone
    // cannot tell which row satisfied the filter or belonged on this page.
    if (
      requireCompletePage &&
      !rowsResult.value.truncated &&
      rowsResult.value.rows.length > ids.length
    )
      return this.singleStatementPage(experimentId, shape, read, page);
    const ordered = this.orderByIds(ids, rowsResult.value, read);
    if (requireCompletePage && !ordered.truncated && ordered.rows.length !== ids.length)
      return failure(AppError.conflict("Page changed during the read"));
    return success(ordered);
  }

  private async singleStatementPage(
    experimentId: string,
    shape: TableShape,
    read: ReadTrace,
    page: PageQuery,
  ): Promise<Result<SchemaData>> {
    const queryResult = await this.buildQuery(experimentId, shape, page);
    if (queryResult.isFailure()) {
      return queryResult;
    }

    const [dataResult, dataMs] = await this.measure(() =>
      this.executeQuery(shape, queryResult.value),
    );
    read.dataMs = dataMs;
    return dataResult;
  }

  /** Only a large table with a payload gains from the second step, which matches rows by id. */
  private readsPayloadLate(shape: TableShape, columns?: string[]): boolean {
    const isLargeTable = shape.metadata.rowCount > LATE_PAYLOAD_MIN_ROWS;
    const hasPayload = shape.variants.length > 0;
    const carriesRowId = columns === undefined || columns.length === 0 || columns.includes(ROW_ID);
    const picksById = this.reads(shape).picksLargePagesById;
    return picksById && !shape.join && isLargeTable && hasPayload && carriesRowId;
  }

  /**
   * The page's rows in the order their ids were picked, one row per picked id. A row outside the
   * page that shares an id comes back too; it is dropped and counted.
   */
  private orderByIds(ids: string[], data: SchemaData, read: ReadTrace): SchemaData {
    const idIndex = data.columns.findIndex(({ name }) => name === ROW_ID);
    const rowsById = new Map<string, SchemaData["rows"]>();
    for (const row of data.rows) {
      const id = row[idIndex];
      if (id !== null) {
        rowsById.set(id, [...(rowsById.get(id) ?? []), row]);
      }
    }

    const rows = ids.flatMap((id) => {
      const row = rowsById.get(id)?.shift();
      return row === undefined ? [] : [row];
    });
    read.droppedRows = data.rows.length - rows.length;
    return { ...data, rows, totalRows: rows.length };
  }

  /** A page the warehouse cut at its byte limit would come back short, and paging on would skip rows. */
  private pageTooLarge(): Result<never> {
    return failure(AppError.badRequest(PAGE_TOO_LARGE_MESSAGE, ErrorCodes.PAGE_TOO_LARGE));
  }

  private flaggedReadUnsupported(): Result<TableDataDto[]> {
    return failure(
      AppError.badRequest(
        "Rows can be filtered by flags only in a read the serving store answers",
        "FLAGGED_READ_UNSUPPORTED",
      ),
    );
  }

  private tablePage(params: {
    tableName: string;
    experiment: ExperimentDto;
    shape: TableShape;
    page: number;
    pageSize: number;
    rowCount: number;
    data: SchemaData;
    latestRowAt: string | null;
  }): TableDataDto {
    const { tableName, experiment, shape, page, pageSize, rowCount, data, latestRowAt } = params;
    return {
      name: tableName,
      catalog_name: experiment.name,
      schema_name: this.databricksPort.CENTRUM_SCHEMA_NAME,
      data: this.transformSchemaData(data, experiment, shape),
      page,
      pageSize,
      totalRows: rowCount,
      totalPages: Math.ceil(rowCount / pageSize),
      latestRowAt,
    };
  }

  private async measure<T>(run: () => Promise<T>): Promise<[T, number]> {
    const startedAt = performance.now();
    const value = await run();
    return [value, Math.round(performance.now() - startedAt)];
  }

  /** One line per read with the warehouse phases split out, so a slow chart names its phase. */
  private logRead(read: ReadTrace, data: SchemaData): void {
    this.logger.log({
      msg: "Experiment data read",
      operation: "getTableData",
      experimentId: read.experimentId,
      tableName: read.tableName,
      source: read.source,
      mode: read.mode,
      metadataMs: read.metadataMs,
      countMs: read.countMs,
      latestRowAtMs: read.latestRowAtMs,
      idsMs: read.idsMs,
      dataMs: read.dataMs,
      annotationsMs: read.annotationsMs,
      droppedRows: read.droppedRows,
      totalMs: Math.round(performance.now() - read.startedAt),
      rows: data.rows.length,
      totalRows: data.totalRows,
      truncated: data.truncated,
    });
  }

  /**
   * Convert schema data to DTO, tag the columns a name clash renamed, and route every row
   * through the contributor anonymiser; the single seat for that policy.
   */
  /** A read's columns, each renamed payload field carrying its own name and where it came from. */
  private describeColumns(
    columns: SchemaData["columns"],
    shape: TableShape,
  ): SchemaDataDto["columns"] {
    const renamed = this.renamedColumns(shape);
    const hidden = this.separatePhoneAnnotations(shape);
    return columns.flatMap((column) => {
      if (column.name === hidden) {
        return [];
      }
      const joined = shape.columns?.find((c) => c.name === column.name);
      const renamedFrom = joined?.renamedFrom ?? renamed.get(column.name);
      return [
        {
          ...column,
          ...(joined?.sourceTable ? { sourceTable: joined.sourceTable } : {}),
          ...(renamedFrom ? { renamedFrom } : {}),
        },
      ];
    });
  }

  /** A read of the annotations also reads the phone's, when they sit in a column of their own. */
  private withPhoneAnnotations(shape: TableShape, columns?: string[]): string[] | undefined {
    const phone = this.separatePhoneAnnotations(shape);
    // A joined read takes the primary table's listed columns, which leave the phone's out.
    if (phone === undefined || columns === undefined || shape.join !== undefined) {
      return columns;
    }
    // A view the infrastructure run has not given the column yet keeps the warehouse's merged cell.
    const isInView = shape.baseColumns?.includes(phone) ?? true;
    const missesPhoneColumn = isInView && columns.includes(ANNOTATIONS) && !columns.includes(phone);
    return missesPhoneColumn ? [...columns, phone] : columns;
  }

  /** The column the phone's annotations come from when it is not the annotations column itself. */
  private separatePhoneAnnotations(shape: TableShape): string | undefined {
    return shape.phoneAnnotationsFrom === ANNOTATIONS ? undefined : shape.phoneAnnotationsFrom;
  }

  /** Each row's annotations, the phone's then the later ones from Postgres, timed as a phase of the read. */
  private async mergedAnnotations(
    read: ReadTrace,
    shape: TableShape,
    data: SchemaData,
  ): Promise<Result<SchemaData>> {
    // An aggregate row stands for many rows, so annotations it groups by stay as they were read.
    if (read.mode === "aggregation") {
      return success(data);
    }

    const [filled, annotationsMs] = await this.measure(() =>
      this.annotationMerger.merge({
        experimentId: read.experimentId,
        tableName: read.tableName,
        data,
        phoneAnnotationsFrom: shape.phoneAnnotationsFrom,
      }),
    );
    read.annotationsMs = annotationsMs;
    return filled;
  }

  private transformSchemaData(
    schemaData: SchemaData,
    experiment: ExperimentDto,
    shape: TableShape,
  ): SchemaDataDto {
    const columns = this.describeColumns(schemaData.columns, shape);

    const rows = schemaData.rows.map((row) => {
      const dataRow: Record<string, string | null> = {};
      row.forEach((value, index) => {
        dataRow[schemaData.columns[index].name] = value;
      });
      return dataRow;
    });
    return {
      columns,
      rows: this.contributorAnonymizer.anonymizeRows(rows, schemaData.columns, experiment),
      totalRows: schemaData.totalRows,
      truncated: schemaData.truncated,
    };
  }
}
