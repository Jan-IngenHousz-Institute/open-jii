import {
  ExperimentTableName,
  WellKnownColumnTypes,
} from "@repo/api/domains/experiment/data/experiment-data.schema";

import type { ExperimentTableType } from "../../../../../experiments/core/models/experiment-data.model";

/** A column of an experiment table, typed as the warehouse's view types it. */
export interface StoreColumn {
  name: string;
  /** The warehouse's type, which pages render by and the store's cells are written in. */
  type: string;
  expression: string;
  /** A contributor or device the store holds as an id, whose details the backend fills in. */
  idOf?: "contributor" | "device";
  /** An as-of read's second device, already the JSON text of its client id and label. */
  isPairText?: boolean;
  /** That device's client id and label, which its own table computes from its own names. */
  matchedDevice?: MatchedDevice;
}

export interface DeviceParts {
  clientId: string;
  label: string;
}

export interface MatchedDevice extends DeviceParts {
  /** The condition under which a row matched one; the warehouse's device is null where none did. */
  isMatched: string;
}

export interface StoreTable {
  view: string;
  /** The table under the view, which a chart reads under the reader's row policy. */
  table: string;
  identifierColumn?: string;
  /** The table's ORDER BY columns after experiment_id, exactly as its migration writes them. */
  key: string[];
  columns: StoreColumn[];
  /** The column holding each JSON payload's text as Spark writes it, from which pages show it. */
  payloadTexts?: Record<string, string>;
  /** The column the phone's own annotations travel in, on a table whose rows carry them. */
  phoneAnnotations?: string;
  /** Whether the experiment's metadata sheets match its rows, by an answer or by the device. */
  takesCustomMetadata?: boolean;
}

const MACROS = "ARRAY<STRUCT<id: STRING, name: STRING, filename: STRING>>";

// An upload holds no annotations. The store ranks a list by its items' fields, so the empty one
// carries the type the other tables' have.
const NO_ANNOTATIONS =
  "CAST([], 'Array(Tuple(id Nullable(String), rowId Nullable(String), type Nullable(String), content Tuple(text Nullable(String), flagType Nullable(String)), createdBy Nullable(String), createdByName Nullable(String), createdAt Nullable(DateTime64(6, \\'UTC\\')), updatedAt Nullable(DateTime64(6, \\'UTC\\'))))')";

// Spark accepts zone ids the store does not know, such as PST or +02:00, and one of those fails the
// whole read; a zone the store does not know reads as no local time.
const KNOWN_ZONE = "timezone IN (SELECT time_zone FROM system.time_zones)";
const ZONE = `if(${KNOWN_ZONE}, timezone, 'UTC')`;

const MEASUREMENT_TIMES: StoreColumn[] = [
  { name: "timestamp", type: "TIMESTAMP", expression: "timestamp" },
  { name: "measurement_time_utc", type: "TIMESTAMP", expression: "timestamp" },
  { name: "timezone", type: "STRING", expression: "timezone" },
  { name: "date", type: "DATE", expression: "toDate(timestamp)" },
];

const LOCAL_TIMES: StoreColumn[] = [
  {
    name: "measurement_time_local",
    type: "STRING",
    expression: `if(${KNOWN_ZONE}, formatDateTime(timestamp, '%Y-%m-%d %H:%i:%S', ${ZONE}), NULL)`,
  },
  {
    name: "local_time",
    type: "STRING",
    expression: `if(${KNOWN_ZONE}, formatDateTime(timestamp, '%H:%i', ${ZONE}), NULL)`,
  },
];

const CONTRIBUTOR: StoreColumn = {
  name: "contributor",
  type: WellKnownColumnTypes.CONTRIBUTOR,
  expression: "user_id",
  idOf: "contributor",
};

const DEVICE: StoreColumn = {
  name: "device",
  type: WellKnownColumnTypes.DEVICE,
  expression: "client_id",
  idOf: "device",
};

// A page shows custom metadata as its fields, which the builder reads from the sheets a read joins;
// whole, it reads as none.
const CUSTOM_METADATA: StoreColumn = {
  name: "custom_metadata",
  type: "VARIANT",
  expression: "CAST(NULL AS Nullable(String))",
};

export const MEASUREMENTS_TABLE: StoreTable = {
  view: "experiment_measurements",
  table: "measurements",
  key: ["timestamp", "id", "ifNull(device_id, '')"],
  phoneAnnotations: "annotations",
  takesCustomMetadata: true,
  columns: [
    { name: "experiment_id", type: "STRING", expression: "experiment_id" },
    { name: "id", type: "BIGINT", expression: "id" },
    { name: "device_id", type: "STRING", expression: "device_id" },
    { name: "device_name", type: "STRING", expression: "device_name" },
    ...MEASUREMENT_TIMES,
    { name: "macros", type: MACROS, expression: "macros" },
    { name: "questions_data", type: "VARIANT", expression: "questions_data" },
    CONTRIBUTOR,
    DEVICE,
    { name: "protocol_id", type: "STRING", expression: "protocol_id" },
    { name: "workbook_run_id", type: "STRING", expression: "workbook_run_id" },
    { name: "latitude", type: "DOUBLE", expression: "latitude" },
    { name: "longitude", type: "DOUBLE", expression: "longitude" },
    { name: "data", type: "VARIANT", expression: "data" },
    { name: "processed_timestamp", type: "TIMESTAMP", expression: "processed_timestamp" },
    ...LOCAL_TIMES,
    { name: "annotations", type: WellKnownColumnTypes.ANNOTATIONS, expression: "annotations" },
    CUSTOM_METADATA,
  ],
};

export const MACRO_RESULTS_TABLE: StoreTable = {
  view: "experiment_macro_results",
  table: "macro_results",
  identifierColumn: "macro_id",
  phoneAnnotations: "annotations",
  takesCustomMetadata: true,
  key: [
    "ifNull(macro_id, '')",
    "timestamp",
    "raw_id",
    "ifNull(macro_filename, '')",
    "ifNull(device_id, '')",
  ],
  columns: [
    { name: "experiment_id", type: "STRING", expression: "experiment_id" },
    { name: "id", type: "BIGINT", expression: "id" },
    { name: "raw_id", type: "BIGINT", expression: "raw_id" },
    { name: "device_id", type: "STRING", expression: "device_id" },
    { name: "device_name", type: "STRING", expression: "device_name" },
    ...MEASUREMENT_TIMES,
    CONTRIBUTOR,
    DEVICE,
    { name: "latitude", type: "DOUBLE", expression: "latitude" },
    { name: "longitude", type: "DOUBLE", expression: "longitude" },
    { name: "macro_id", type: "STRING", expression: "macro_id" },
    { name: "macro_name", type: "STRING", expression: "macro_name" },
    { name: "macro_filename", type: "STRING", expression: "macro_filename" },
    { name: "workbook_run_id", type: "STRING", expression: "workbook_run_id" },
    { name: "macro_output", type: "VARIANT", expression: "macro_output" },
    { name: "macro_error", type: "STRING", expression: "macro_error" },
    { name: "processed_timestamp", type: "TIMESTAMP", expression: "processed_timestamp" },
    { name: "questions_data", type: "VARIANT", expression: "questions_data" },
    ...LOCAL_TIMES,
    { name: "annotations", type: WellKnownColumnTypes.ANNOTATIONS, expression: "annotations" },
    CUSTOM_METADATA,
  ],
  payloadTexts: { macro_output: "macro_output_text" },
};

export const UPLOADS_TABLE: StoreTable = {
  view: "experiment_uploads",
  table: "uploads",
  identifierColumn: "upload_table_id",
  key: ["ifNull(upload_table_id, '')", "uploaded_at", "id"],
  columns: [
    { name: "id", type: "BIGINT", expression: "id" },
    { name: "experiment_id", type: "STRING", expression: "experiment_id" },
    { name: "upload_table_id", type: "STRING", expression: "upload_table_id" },
    { name: "upload_table_name", type: "STRING", expression: "upload_table_name" },
    { name: "upload_id", type: "STRING", expression: "upload_id" },
    { name: "uploaded_at", type: "TIMESTAMP", expression: "uploaded_at" },
    { name: "uploaded_data", type: "VARIANT", expression: "uploaded_data" },
    { ...CONTRIBUTOR, expression: "created_by" },
    { name: "annotations", type: WellKnownColumnTypes.ANNOTATIONS, expression: NO_ANNOTATIONS },
    CUSTOM_METADATA,
  ],
  payloadTexts: { uploaded_data: "uploaded_data_text" },
};

export class StoreTables {
  /** The table a type reads. Of the static tables the store holds only raw data so far. */
  static of(tableType: ExperimentTableType, tableName: string): StoreTable | null {
    if (tableType === "macro") {
      return MACRO_RESULTS_TABLE;
    }
    if (tableType === "upload") {
      return UPLOADS_TABLE;
    }
    return tableName === ExperimentTableName.RAW_DATA ? MEASUREMENTS_TABLE : null;
  }

  /** Macro and upload tables are named by ids, which no static table's name can be. */
  static holds(tableName: string): boolean {
    const isStaticName = Object.values(ExperimentTableName).some((name) => name === tableName);
    return !isStaticName || StoreTables.of("static", tableName) !== null;
  }
}
