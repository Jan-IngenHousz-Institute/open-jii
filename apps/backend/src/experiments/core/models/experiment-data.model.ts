import { ExperimentTableName } from "@repo/api/domains/experiment/data/experiment-data.schema";
import type { ExperimentDataFlagged } from "@repo/api/domains/experiment/data/experiment-data.schema";

import type {
  AggregationSpec,
  FilterCondition,
  QueryOrdering,
} from "../../../common/modules/databricks/services/query-builder/query-builder.types";
import { INLINE_RESULT_BYTE_LIMIT } from "../../../common/modules/databricks/services/sql/sql.types";

export type VariantColumn = "macro_output" | "questions_data" | "custom_metadata" | "uploaded_data";

/** What a payload field reads as when the table already holds its name: `device_output`. */
export const VARIANT_COLUMN_SUFFIX: Record<VariantColumn, string> = {
  macro_output: "output",
  questions_data: "answer",
  custom_metadata: "metadata",
  uploaded_data: "upload",
};

export type ExperimentTableType = "static" | "macro" | "upload";

/** Where a read of experiment data goes: the warehouse's views, or the serving store. */
export type ExperimentDataSource = "warehouse" | "store";

export interface ExperimentTableVersion {
  identifier: string;
  displayName: string | null;
  totalRows: number;
  latestRowAt: string | null;
  schemaRevision: string | null;
  contentRevision: string | null;
}

export type ExperimentTablesChange =
  | { type: "changed"; tables: ExperimentTableVersion[] }
  | { type: "heartbeat" };

export const PAGE_TOO_LARGE_MESSAGE =
  "This page holds more data than one read can return. Choose a smaller page size.";

/**
 * The most one read may return, the warehouse's inline limit. A store read counts it on its cells'
 * JSON text, which approximates the warehouse's own count; the two have not been measured apart.
 */
export const PAGE_BYTE_LIMIT = INLINE_RESULT_BYTE_LIMIT;

export interface TableConfig {
  displayName: string;
  defaultSortColumn?: string;
  errorColumn?: string;
  exceptColumns: string[];
  variantColumns: VariantColumn[];
  /** The warehouse view's column holding the phone's annotations alone, beside the merged ones. */
  phoneAnnotationsColumn?: string;
}

/** Full configuration for known static tables (display + query). */
export const STATIC_TABLE_CONFIG: Partial<Record<string, TableConfig>> = {
  [ExperimentTableName.RAW_DATA]: {
    displayName: "Raw Data",
    defaultSortColumn: "timestamp",
    exceptColumns: ["experiment_id", "client_id"],
    variantColumns: ["questions_data", "custom_metadata"],
    phoneAnnotationsColumn: "payload_annotations",
  },
  [ExperimentTableName.DEVICE]: {
    displayName: "Device Metadata",
    defaultSortColumn: "processed_timestamp",
    exceptColumns: ["experiment_id"],
    variantColumns: [],
  },
};

/** Full configuration for macro tables (display + query). */
export const MACRO_TABLE_CONFIG: TableConfig = {
  displayName: "Processed Data",
  defaultSortColumn: "timestamp",
  errorColumn: "macro_error",
  exceptColumns: [
    "experiment_id",
    "client_id",
    "raw_id",
    "macro_id",
    "macro_name",
    "macro_filename",
    "date",
  ],
  variantColumns: ["macro_output", "questions_data", "custom_metadata"],
  phoneAnnotationsColumn: "payload_annotations",
};

/** Full configuration for user-uploaded tables (display + query). */
export const UPLOAD_TABLE_CONFIG: TableConfig = {
  displayName: "Uploaded Data",
  defaultSortColumn: "uploaded_at",
  exceptColumns: ["experiment_id", "upload_table_id", "upload_table_name", "upload_id"],
  variantColumns: ["uploaded_data", "custom_metadata"],
};

/**
 * Experiment table metadata returned from the Databricks metadata cache table.
 * Used across the adapter, port, and repository layers.
 */
export interface ExperimentTableMetadata {
  identifier: string;
  tableType: ExperimentTableType;
  displayName: string | null;
  rowCount: number;
  /**
   * ISO time the newest row's data reached the platform; for a macro result, its source
   * measurement's. Null for an empty table or one without arrival times.
   */
  latestRowAt: string | null;
  /** Changes whenever any of the table's schemas does, and the store's when its columns do. */
  schemaRevision: string | null;
  /** Changes whenever the rows the table holds do, in whatever order they arrive. Only the store's. */
  contentRevision?: string | null;
  macroSchema?: string | null;
  questionsSchema?: string | null;
  customMetadataSchema?: string | null;
  uploadSchema?: string | null;
}

export interface ExperimentQuerySource {
  baseColumns?: string[];
  tableName: string;
  tableType: ExperimentTableType;
  variants?: { columnName: string; schema: string; suffix?: string }[];
  reservedColumns?: string[];
  exceptColumns?: string[];
}

export interface ExperimentAsOfJoin {
  secondary: ExperimentQuerySource;
  primaryColumns: string[];
  secondaryColumns: { name: string; alias: string }[];
  matchColumn: string;
  primaryTimeColumn: string;
  primaryTimeType: string;
  secondaryTimeColumn: string;
  secondaryTimeType: string;
  toleranceMinutes: number;
}

/**
 * A read filtered by flags: which rows it keeps, and the rows flagged after they were measured,
 * from Postgres.
 */
export interface FlaggedRows {
  kind: ExperimentDataFlagged;
  addedRowIds: string[];
}

export interface ExperimentQueryParams {
  baseColumns?: string[];
  join?: ExperimentAsOfJoin;
  tableName: string;
  tableType: ExperimentTableType;
  experimentId: string;
  columns?: string[];
  variants?: { columnName: string; schema: string; suffix?: string }[];
  reservedColumns?: string[];
  exceptColumns?: string[];
  filters?: FilterCondition[];
  aggregation?: AggregationSpec;
  distinct?: boolean;
  ordering?: QueryOrdering;
  limit?: number;
  offset?: number;
  /** Only the store reads by flags; a flagged read is refused before it could reach the warehouse. */
  flagged?: FlaggedRows;
  /**
   * A chart's read. In the store it reads the tables, with FINAL, under the reader's row policy,
   * and its payload fields as JSON values, not the text a page shows.
   */
  isChartRead?: boolean;
}

/**
 * Transformed schema data DTO returned to consumers.
 */
export interface SchemaDataDto {
  columns: {
    name: string;
    type_name: string;
    type_text: string;
    sourceTable?: { tableName: string; columnName: string };
    renamedFrom?: { name: string; source: VariantColumn };
  }[];
  rows: Record<string, string | null>[];
  totalRows: number;
  truncated: boolean;
}

export interface TableColumnsDto {
  columns: SchemaDataDto["columns"];
  /** By table, the store's schema revision the columns were built from. None when the warehouse built them. */
  schemaRevisions?: Record<string, string | null>;
}

/**
 * Table data DTO with pagination metadata.
 */
export interface TableDataDto {
  name: string;
  catalog_name: string;
  schema_name: string;
  data?: SchemaDataDto;
  page: number;
  pageSize: number;
  totalPages: number;
  totalRows: number;
  filterEvaluatedAt?: string;
}
