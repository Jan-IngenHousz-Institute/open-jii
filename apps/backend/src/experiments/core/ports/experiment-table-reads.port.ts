import type { QueryOrdering } from "../../../common/modules/databricks/services/query-builder/query-builder.types";
import type { SchemaData } from "../../../common/modules/databricks/services/sql/sql.types";
import type { Result } from "../../../common/utils/fp-utils";
import type {
  ExperimentQueryParams,
  ExperimentTableMetadata,
  ExperimentTableType,
  ExperimentViewColumn,
} from "../models/experiment-data.model";
import type { StoreQuery } from "./serving-store.port";

/**
 * A read one source built and only that source runs. The store's fields stay on the one shape,
 * which the warehouse leaves empty, so neither source checks at run time who built a query.
 */
export interface TableQuery extends StoreQuery {
  distinct: boolean;
  /** A distinct store read's limit, applied once filled devices that read alike are one row. */
  limitAfterDetails?: number;
}

export const READING_ORDER = "__openjii_reading_order";
/** Private keys of a parent row's place in the order, removed before the response. */
export const READING_PARENT_X = "__openjii_reading_parent_x";
export const READING_PARENT_TIME = "__openjii_reading_parent_time";

/** Without a limit the engine counts the points directly, without expanding them. */
export interface TimedListRead {
  lists: { name: string; time: string; value: string }[];
  context: string[];
  includeRows: boolean;
  ordering?: QueryOrdering;
  orderType?: string;
  parentTime?: "numeric" | "temporal";
  parentKey?: typeof READING_PARENT_X | typeof READING_PARENT_TIME;
  limit?: number;
}

/** Where experiment data is read from: the warehouse's views, or the serving store. */
export interface ExperimentTableReads {
  /** Whether a page of a large table is better picked by id before its rows are read in full. */
  readonly picksLargePagesById: boolean;

  /** Whether the tables listing is cheap enough to read afresh on every check an open page makes. */
  readonly listsTablesAfresh: boolean;

  /** Whether the source holds the table at all; a read of one it lacks goes to the warehouse. */
  readsTable(tableName: string): boolean;

  tablesMetadata(experimentId: string): Promise<Result<ExperimentTableMetadata[]>>;

  /**
   * One table's newest row time, read now rather than from the cached listing. The store stops its
   * read once `signal` aborts; the warehouse runs its statement to the end.
   */
  latestRowAt(
    experimentId: string,
    tableType: ExperimentTableType,
    identifier: string,
    signal: AbortSignal,
  ): Promise<Result<string | null>>;

  viewColumns(
    tableType: ExperimentTableType,
    identifier: string,
  ): Promise<Result<ExperimentViewColumn[]>>;

  buildQuery(params: ExperimentQueryParams): Promise<Result<TableQuery>>;

  /** A read of how many rows another would return, in a column named `total`. */
  countQuery(query: TableQuery): TableQuery;

  timedListsQuery(query: TableQuery, read: TimedListRead): TableQuery;

  /**
   * The distinct device labels a read of `device.serial_number` holds, blank ones left out, case
   * folded for the order with the label itself breaking ties, one page at a time.
   */
  deviceLabelsQuery(query: TableQuery, limit: number, offset: number): TableQuery;

  runQuery(query: TableQuery): Promise<Result<SchemaData>>;
}
