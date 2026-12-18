import { z } from "zod";

/**
 * Core table names that are always present in the centrum schema
 */
export const ExperimentTableName = {
  RAW_DATA: "raw_data",
  DEVICE: "device",
} as const;

export type ExperimentTableNameType =
  (typeof ExperimentTableName)[keyof typeof ExperimentTableName];

/**
 * Zod enum for core table names
 */
export const zExperimentTableName = z.enum(["raw_data", "device"]);

/**
 * Union type: core table names OR string (for dynamic macro tables)
 */
export const zExperimentTableNameInput = z.union([
  zExperimentTableName,
  z.string().min(1).max(256),
]);

// Fixed table name every ambyte upload lands in, shared by the FE picker and
// the pipeline's UPLOAD_TABLE_NAME widget. Not a core table (only present once
// ambyte data is uploaded), so kept out of ExperimentTableName.
export const AMBYTE_UPLOAD_TABLE_NAME = "raw_ambyte_data";

/** The payload a flattened field came from. */
export const zExperimentDataColumnSource = z.enum([
  "macro_output",
  "questions_data",
  "custom_metadata",
  "uploaded_data",
]);

export type ExperimentDataColumnSource = z.infer<typeof zExperimentDataColumnSource>;

// Data column schema
export const zExperimentDataColumn = z.object({
  name: z.string(),
  type_name: z.string(),
  type_text: z.string(),
  /**
   * Set when a payload field could not keep its own name because the table already has a column
   * by it. `name` is then the key the field reads as; this is its own name and where it came from.
   */
  sourceTable: z.object({ tableName: z.string(), columnName: z.string() }).optional(),
  renamedFrom: z.object({ name: z.string(), source: zExperimentDataColumnSource }).optional(),
});

export type ExperimentDataColumn = z.infer<typeof zExperimentDataColumn>;

// Experiment data schema
export const zExperimentData = z.object({
  columns: z.array(zExperimentDataColumn),
  rows: z.array(z.record(z.string(), z.unknown().nullable())),
  totalRows: z.number().int(),
  truncated: z
    .boolean()
    .describe("True when more rows matched than were returned; totalRows then counts them all"),
});

export type ExperimentData = z.infer<typeof zExperimentData>;

// Aggregate function enum shared by the visualization dataConfig, the ad-hoc
// data query endpoint, and dashboard widgets.
export const zExperimentAggregationFunction = z.enum([
  "sum",
  "avg",
  "count",
  "count_distinct",
  "min",
  "max",
  "std",
  "var",
  "cumsum",
  "previous",
  "change_from_previous",
  "row_number",
  "latest",
  "earliest",
  // Bivariate. `corr(a, b)` produces the Pearson correlation between
  // the source's primary `column` and `secondColumn`. Spearman is built
  // on top of `corr` over `RANK() OVER` window outputs in the SQL builder.
  "corr",
]);

export type AggregateKind = "row" | "running" | "rowWindow";

export function aggregateKind(fn: ExperimentAggregationFunction): AggregateKind {
  if (fn === "cumsum") return "running";
  if (fn === "previous" || fn === "change_from_previous" || fn === "row_number") {
    return "rowWindow";
  }
  return "row";
}

export function requiresGroupBy(fn: ExperimentAggregationFunction): boolean {
  return aggregateKind(fn) === "row";
}

export function takesWindow(fn: ExperimentAggregationFunction): boolean {
  return aggregateKind(fn) === "rowWindow" || fn === "latest" || fn === "earliest";
}

export function hasRowWindowGroupingConflict(
  functions: readonly ExperimentAggregationFunction[],
  hasGrouping: boolean,
): boolean {
  return (
    functions.some((fn) => aggregateKind(fn) === "rowWindow") &&
    (hasGrouping || functions.some(requiresGroupBy))
  );
}

/** No grouping and only running or row-window aggregates, so the read keeps every row. */
export function isWindowOnlyAggregation(
  aggregation:
    | {
        groupBy?: readonly unknown[];
        functions?: readonly { function: ExperimentAggregationFunction }[];
      }
    | undefined,
): boolean {
  const functions = aggregation?.functions ?? [];
  return (
    (aggregation?.groupBy?.length ?? 0) === 0 &&
    functions.length > 0 &&
    !functions.some((item) => requiresGroupBy(item.function))
  );
}

export const ORDER_COLUMN_REQUIRED_MESSAGE = "Choose an Ordered by column for this aggregate";
export const ORDER_COLUMN_FORBIDDEN_MESSAGE = "This aggregate does not accept an Ordered by column";
export const PARTITION_COLUMN_FORBIDDEN_MESSAGE = "Only row windows accept a Per column";
export const MAX_AGGREGATION_FUNCTIONS = 50;
export const MAX_ROW_WINDOW_SPECS = 10;

export const ROW_WINDOW_GROUPING_MESSAGE =
  "Previous value, Change from previous and Row number keep every row, so they cannot share a chart with grouped series.";

/**
 * Per-series aggregates that take two columns. The SQL builder needs
 * to know the second column to emit `corr(a, b)`; everything else only
 * needs the primary `column`. Listing them centrally so that schema
 * refinements and SQL builder branches stay in sync.
 */
export const BIVARIATE_AGGREGATES = ["corr"] as const;
export type ExperimentBivariateAggregate = (typeof BIVARIATE_AGGREGATES)[number];
export function isBivariateAggregate(fn: unknown): fn is ExperimentBivariateAggregate {
  return typeof fn === "string" && (BIVARIATE_AGGREGATES as readonly string[]).includes(fn);
}

// Generic data query primitives (filters, time bucketing, aggregation),
// reused by the visualization `dataConfig`, the ad-hoc data query endpoint,
// and dashboard filter widgets / table view.

export const zExperimentDataFilterOperator = z.enum([
  "equals",
  "not_equals",
  "greater_than",
  "less_than",
  "greater_than_or_equal",
  "less_than_or_equal",
  "between",
  "contains",
  "in",
  "not_in",
]);

export const zExperimentRelativeTimeWindow = z.discriminatedUnion("unit", [
  z.object({ last: z.union([z.literal(1), z.literal(24)]), unit: z.literal("hours") }).strict(),
  z
    .object({
      last: z.union([z.literal(7), z.literal(30), z.literal(90)]),
      unit: z.literal("days"),
    })
    .strict(),
]);

// Non-empty scalar / non-empty array enforced natively so the schema is
// also the FE "this filter is applicable" gate.
export const zExperimentDataFilterValue = z.union([
  z.string().min(1),
  z.number(),
  z.boolean(),
  z.array(z.union([z.string().min(1), z.number()])).min(1),
  zExperimentRelativeTimeWindow,
]);

// superRefine enforces operator-specific value shape that the value union
// can't express natively (between needs a 2-tuple, contains needs a string).
export const zExperimentDataFilter = z
  .object({
    column: z.string().min(1, "Filter column is required"),
    operator: zExperimentDataFilterOperator,
    value: zExperimentDataFilterValue,
  })
  .superRefine((filter, ctx) => {
    const { operator, value } = filter;
    const isArray = Array.isArray(value);
    const issue = (message: string) =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["value"], message });

    if (typeof value === "object" && !isArray) {
      if (operator !== "between") {
        issue("Relative time windows require the 'between' operator");
      }
      return;
    }
    if (operator === "in" || operator === "not_in") {
      if (!isArray) {
        issue(`'${operator}' operator requires a non-empty array of values`);
      }
      return;
    }
    if (operator === "between") {
      if (!isArray || value.length !== 2) {
        issue("'between' operator requires a [start, end] array");
        return;
      }
      const [start, end] = value;
      if (typeof start !== typeof end) {
        issue("'between' bounds must be the same type");
      }
      return;
    }
    if (isArray) {
      issue(`Operator '${operator}' does not accept array values`);
      return;
    }
    if (
      operator === "greater_than" ||
      operator === "less_than" ||
      operator === "greater_than_or_equal" ||
      operator === "less_than_or_equal"
    ) {
      const isComparable =
        typeof value === "number" ||
        (typeof value === "string" && !Number.isNaN(Date.parse(value)));
      if (!isComparable) {
        issue(`Operator '${operator}' requires a number or ISO date string`);
      }
    }
    if (operator === "contains" && typeof value !== "string") {
      issue("'contains' operator requires a string value");
    }
  });

/**
 * A filter in a saved chart as reads return it. A chart stored with a filter the save rules now
 * refuse still has to load, so this keeps only the shape; zExperimentDataFilter carries the rules.
 */
export const zExperimentDataStoredFilter = z.object({
  column: z.string(),
  operator: zExperimentDataFilterOperator,
  value: z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.array(z.union([z.string(), z.number()])),
    zExperimentRelativeTimeWindow,
  ]),
});

// date_trunc units we expose. Kept to whole units that Databricks supports
// natively; sub-second buckets aren't useful for sensor data.
export const zExperimentTimeBucketUnit = z.enum([
  "minute",
  "hour",
  "day",
  "week",
  "month",
  "quarter",
  "year",
]);

export const zExperimentWidthBucket = z.object({
  origin: z
    .number()
    .finite()
    .describe("Where bucket 0 starts, in epoch milliseconds on a time axis"),
  width: z.number().finite().positive().describe("Bucket width, in milliseconds on a time axis"),
  scale: z.enum(["time", "number"]).describe("Whether the column is a timestamp or a number"),
});

// A grouping key. When `timeBucket` is set, the column is bucketed via
// `date_trunc(unit, column)`; the resulting alias is `${column}_${unit}`.
// `widthBucket` groups into equal-width buckets and projects the bucket
// index as `${column}_bucket`.
export const zExperimentGroupByItem = z
  .object({
    column: z.string().min(1, "Group-by column is required"),
    timeBucket: zExperimentTimeBucketUnit.optional(),
    widthBucket: zExperimentWidthBucket.optional(),
  })
  .refine(
    (item) => item.timeBucket === undefined || item.widthBucket === undefined,
    "A group-by column takes a calendar bucket or a width bucket, not both",
  );

export const zExperimentWindowColumn = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.string().trim().min(1).optional(),
);

// `column: "*"` is allowed with count, cumsum and row_number: count(*) is
// the row-count form, and `cumsum(*)` is cumulative row count (running
// total of `count(*)` per group). Aliases default to `${column}_${function}`
// if omitted; the SQL builder applies that.
export const zExperimentAggregationItem = z
  .object({
    column: z.string().min(1, "Aggregation column is required"),
    function: zExperimentAggregationFunction,
    alias: z.string().optional(),
    /**
     * Required when `function` is bivariate (currently `corr`). The SQL
     * builder emits `corr(column, secondColumn) AS alias`. Optional in
     * the schema so non-bivariate items don't have to set it; the
     * `superRefine` below requires it for bivariate functions and
     * forbids it otherwise so unrelated entries can't carry stale
     * `secondColumn` state.
     */
    secondColumn: z.string().optional(),
    partitionColumn: zExperimentWindowColumn,
    orderColumn: zExperimentWindowColumn,
  })
  .superRefine((item, ctx) => {
    if (item.column === "*" && !["count", "cumsum", "row_number"].includes(item.function)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["column"],
        message: "'*' column is only allowed with count, cumsum or row_number",
      });
    }
    if (takesWindow(item.function)) {
      if (!item.orderColumn?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["orderColumn"],
          message: ORDER_COLUMN_REQUIRED_MESSAGE,
        });
      }
    } else if (item.orderColumn !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["orderColumn"],
        message: ORDER_COLUMN_FORBIDDEN_MESSAGE,
      });
    }
    if (item.partitionColumn !== undefined && aggregateKind(item.function) !== "rowWindow") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["partitionColumn"],
        message: PARTITION_COLUMN_FORBIDDEN_MESSAGE,
      });
    }
    if (isBivariateAggregate(item.function)) {
      if (!item.secondColumn || item.secondColumn.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["secondColumn"],
          message: `Function '${item.function}' requires a second column`,
        });
      }
    } else if (item.secondColumn !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["secondColumn"],
        message: `Function '${item.function}' does not accept a second column`,
      });
    }
  });

// Aggregation must contribute at least one column to the projection. An
// empty object would generate an invalid SELECT with no projection and is
// almost certainly a UI bug.
export const zExperimentDataAggregation = z
  .object({
    groupBy: z.array(zExperimentGroupByItem).optional(),
    functions: z.array(zExperimentAggregationItem).optional(),
  })
  .refine(
    (agg) => (agg.groupBy?.length ?? 0) > 0 || (agg.functions?.length ?? 0) > 0,
    "Aggregation must include at least one groupBy or function",
  )
  .superRefine((aggregation, ctx) => {
    const functions = aggregation.functions ?? [];
    if (
      hasRowWindowGroupingConflict(
        functions.map((item) => item.function),
        (aggregation.groupBy?.length ?? 0) > 0,
      )
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["functions"],
        message: ROW_WINDOW_GROUPING_MESSAGE,
      });
    }
  });

const zExperimentDataReadAggregation = zExperimentDataAggregation
  .safeExtend({
    functions: z.array(zExperimentAggregationItem).max(MAX_AGGREGATION_FUNCTIONS).optional(),
  })
  .superRefine((aggregation, ctx) => {
    const functions = aggregation.functions ?? [];
    const windowSpecs = new Set(
      functions
        .filter((item) => aggregateKind(item.function) === "rowWindow")
        .map((item) => JSON.stringify([item.partitionColumn ?? null, item.orderColumn])),
    );
    if (windowSpecs.size > MAX_ROW_WINDOW_SPECS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["functions"],
        message: `Use no more than ${MAX_ROW_WINDOW_SPECS} different Per and Ordered by combinations in one query`,
      });
    }
  });

export type ExperimentDataFilterOperator = z.infer<typeof zExperimentDataFilterOperator>;
export type ExperimentDataFilterValue = z.infer<typeof zExperimentDataFilterValue>;
export type ExperimentRelativeTimeWindow = z.infer<typeof zExperimentRelativeTimeWindow>;
export type ExperimentDataFilter = z.infer<typeof zExperimentDataFilter>;
export type ExperimentTimeBucketUnit = z.infer<typeof zExperimentTimeBucketUnit>;
export type ExperimentGroupByItem = z.infer<typeof zExperimentGroupByItem>;
export type ExperimentAggregationFunction = z.infer<typeof zExperimentAggregationFunction>;
export type ExperimentAggregationItem = z.infer<typeof zExperimentAggregationItem>;
export type ExperimentDataAggregation = z.infer<typeof zExperimentDataAggregation>;

// Hard ceiling on rows returned when filtering/aggregating, and the default when
// the caller sets no `limit`. The page-based pagination path uses pageSize
// instead; this only kicks in for the "non-paginated" branches (specific
// columns, filtered, or aggregated).
export const DATA_QUERY_MAX_LIMIT = 100_000;

// Powers the searchable categorical filter UI: GET this endpoint with a
// table + column and you get back the distinct (non-null) values, capped
// at `limit`.
export const DISTINCT_VALUES_DEFAULT_LIMIT = 200;
export const DISTINCT_VALUES_MAX_LIMIT = 1_000;

// A read carries a chart's or table's own filters, its dashboard's filter widgets and, zoomed in,
// the window's range. Each editor stops at its share, so no read the app builds passes the limit.
export const MAX_READ_FILTERS = 100;
export const MAX_CHART_FILTERS = 50;
export const MAX_DASHBOARD_FILTERS = MAX_READ_FILTERS - MAX_CHART_FILTERS - 1;

// Helper: parse a JSON-encoded query string and validate against the inner
// schema. Used to ferry `filters` / `aggregation` through GET query params
// without giving up the structured shape on the server.
function jsonQuerySchema<S extends z.ZodTypeAny>(inner: S) {
  return z
    .string()
    .transform((raw, ctx) => {
      try {
        return JSON.parse(raw) as unknown;
      } catch {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Invalid JSON" });
        return z.NEVER;
      }
    })
    .pipe(inner);
}

export const zExperimentDataJoin = z.object({
  tableName: zExperimentTableNameInput,
  matchColumn: z.string().min(1),
  primaryTimeColumn: z.string().min(1),
  secondaryTimeColumn: z.string().min(1),
  // Keep the interval exactly representable in microseconds.
  toleranceMinutes: z
    .number()
    .int()
    .nonnegative()
    .max(Math.floor(Number.MAX_SAFE_INTEGER / 60_000_000)),
});

export type ExperimentDataJoin = z.infer<typeof zExperimentDataJoin>;

export const zExperimentDataFlagged = z.enum(["only", "exclude"]);

export type ExperimentDataFlagged = z.infer<typeof zExperimentDataFlagged>;

/**
 * A filter as a read applies it, its in list no longer than one page of the column's distinct
 * values. Dashboards keep the looser zExperimentDataFilter and saved charts load through
 * zExperimentDataStoredFilter, so one saved with a longer list still loads.
 */
export const zExperimentDataReadFilter = zExperimentDataFilter.superRefine((filter, ctx) => {
  const isLongList = Array.isArray(filter.value) && filter.value.length > DISTINCT_VALUES_MAX_LIMIT;
  if (isLongList) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["value"],
      message: `A filter takes at most ${DISTINCT_VALUES_MAX_LIMIT} values`,
    });
  }
});

const zExperimentDataFilters = z.array(zExperimentDataReadFilter).max(MAX_READ_FILTERS);

/** A chart's or table's own filters as an editor may save them, leaving room for the rest. */
export const zExperimentDataChartFilters = z
  .array(zExperimentDataReadFilter)
  .max(MAX_CHART_FILTERS);

/** A read's numbers, coerced from a query string or taken as they are from a JSON body. */
function experimentDataReadNumbers<N extends z.ZodNumber | z.ZodCoercedNumber>(number: () => N) {
  return {
    page: number().int().min(1).optional().describe("Page number for pagination"),
    pageSize: number().int().min(1).max(1000).optional().describe("Number of rows per page"),
    // `limit` only takes effect when filters or aggregation switch the
    // response off the page-based path. Page/pageSize keep their existing
    // semantics in the legacy paginated read.
    limit: number()
      .int()
      .positive()
      .max(DATA_QUERY_MAX_LIMIT)
      .optional()
      .describe(
        `Hard cap on returned rows for filtered/aggregated reads, ${DATA_QUERY_MAX_LIMIT} when omitted. Ignored when page/pageSize are used.`,
      ),
  };
}

const experimentDataQueryNumbers = experimentDataReadNumbers(() => z.coerce.number());
const readFilterDescription = `A read accepts at most ${MAX_READ_FILTERS} filters and ${DISTINCT_VALUES_MAX_LIMIT} values per list. not_in supports numeric, STRING, and BOOLEAN columns and keeps nulls. Use JSON strings for numeric tokens whose exact spelling matters. JSON numbers are parsed before the comparison checks and may already have rounded.`;

export const MAX_TIMED_LIST_COLUMNS = 20;
export const EPOCH_TIME_BOUNDS = {
  min: Date.UTC(2000, 0, 1),
  max: Date.UTC(9999, 11, 31, 23, 59, 59, 999),
} as const;

export const zExperimentTimedLists = z.object({
  columns: z.array(z.string().min(1)).min(1).max(MAX_TIMED_LIST_COLUMNS),
  includeRows: z.boolean(),
});
export type ExperimentTimedLists = z.infer<typeof zExperimentTimedLists>;

export const READING_SERIES = "__openjii_reading_series";
export const READING_TIME = "__openjii_reading_time";
export const READING_VALUE = "__openjii_reading_value";

const timedListsDescription = `Expand the selected lists of {t, v} pairs after filtering and time matching. Only readings with a finite time are included. The reserved output columns ${READING_SERIES}, ${READING_TIME} and ${READING_VALUE} contain the list name, time and value. With includeRows, each parent row also appears with an empty series name and null time and value. The limit counts readings and included parent rows together and keeps the highest times across all series, which are the newest readings when the times are Unix milliseconds. Parent rows share the time window when orderBy is a timestamp or date. For numeric X, a heuristic treats values from the start of 2000 through the end of 9999 UTC as Unix milliseconds, inclusive. Null and NaN numeric values and missing timestamps sort last at the limit. Other numeric values, a text X (even when displayed as Date) and no X give the parent no time, so those rows are kept before any reading at the limit. Paging or aggregation returns HTTP 400.`;

export const zExperimentDataQuery = z.object({
  timedLists: jsonQuerySchema(zExperimentTimedLists)
    .optional()
    .describe(`JSON-encoded. ${timedListsDescription}`),
  page: experimentDataQueryNumbers.page,
  pageSize: experimentDataQueryNumbers.pageSize,
  tableName: zExperimentTableNameInput.describe(
    "Table name: 'raw_data', 'device', macro UUID, or upload_table_id",
  ),
  columns: z
    .string()
    .optional()
    .describe(
      "Specific columns to fetch. If provided with tableName, fetches full data for these columns only. A page the serving store answers shows custom metadata only as its fields, each a column of its own; the custom_metadata column itself reads null there. In a metadata sheet whose rows hold objects or mix kinds within one field, a row holding an integer past 64 bits cannot be read there, so each of its fields can show an older matching sheet's value instead, and reads as empty only when no older matching sheet holds it; the web upload makes no objects, and such an integer only from an Excel number that large",
    ),
  orderBy: z.string().optional().describe("Column name to order results by"),
  orderDirection: z.enum(["ASC", "DESC"]).optional().describe("Sort direction for ordering"),
  // JSON-encoded to carry the structured shapes in a URL; zExperimentDataReadBody takes them as
  // JSON for a read too long for one.
  filters: jsonQuerySchema(zExperimentDataFilters)
    .optional()
    .describe(
      `JSON-encoded array of filter conditions applied as a WHERE clause. ${readFilterDescription}`,
    ),
  join: jsonQuerySchema(zExperimentDataJoin)
    .optional()
    .describe(
      "JSON-encoded second-table settings for latest earlier readings matched by key and time",
    ),
  aggregation: jsonQuerySchema(zExperimentDataReadAggregation)
    .optional()
    .describe("JSON-encoded GROUP BY + aggregate functions"),
  flagged: zExperimentDataFlagged
    .optional()
    .describe(
      "Only rows with a flag, or only rows without one, counting flags recorded on the phone and those added afterwards. Only a read the serving store answers can be filtered by flags, a page or a chart of a table it holds, joined only to another table it holds, and only while the serving store serves the caller's reads; a read through the warehouse, such as a chart grouped by device and by a raw x over more rows than a chart reads, answers 400 FLAGGED_READ_UNSUPPORTED. A table with more flagged rows than one read can name, from about 15,000 depending on the length of their ids, answers 400 FLAGGED_READ_TOO_LARGE",
    ),
  limit: experimentDataQueryNumbers.limit,
});

/** The read zExperimentDataQuery takes, as a JSON body: the same fields, as JSON values. */
export const zExperimentDataReadBody = zExperimentDataQuery.extend({
  timedLists: zExperimentTimedLists.optional().describe(timedListsDescription),
  ...experimentDataReadNumbers(() => z.number()),
  filters: zExperimentDataFilters
    .optional()
    .describe(`Filter conditions applied as a WHERE clause. ${readFilterDescription}`),
  join: zExperimentDataJoin
    .optional()
    .describe("Second-table settings for latest earlier readings matched by key and time"),
  aggregation: zExperimentDataReadAggregation.optional().describe("GROUP BY + aggregate functions"),
});

export const zExperimentDistinctValuesQuery = z.object({
  tableName: zExperimentTableNameInput.describe("Table to scan"),
  column: z.string().min(1).describe("Column whose distinct values to return"),
  offset: z.coerce
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe("Number of sorted DEVICE labels to skip. Other columns support only zero."),
  limit: z.coerce
    .number()
    .int()
    .positive()
    .max(DISTINCT_VALUES_MAX_LIMIT)
    .optional()
    .describe(
      `Hard cap on returned values (default ${DISTINCT_VALUES_DEFAULT_LIMIT}, max ${DISTINCT_VALUES_MAX_LIMIT}).`,
    ),
});

export const zExperimentDistinctValuesResponse = z.object({
  values: z
    .array(z.union([z.string(), z.number()]))
    .describe("Distinct non-null values, sorted ascending. Device columns return display names."),
  truncated: z.boolean().describe("True when the column has more values than `limit` returned"),
});

export const zExperimentTableColumnsQuery = z.object({
  join: jsonQuerySchema(zExperimentDataJoin)
    .optional()
    .describe(
      "JSON-encoded second-table settings for latest earlier readings matched by key and time",
    ),
  tableName: zExperimentTableNameInput.describe("Table whose columns to return"),
});

export const zExperimentTableColumnsResponse = z.object({
  columns: z
    .array(zExperimentDataColumn)
    .describe("The columns a read of the table returns, in order"),
});

export const zExperimentDataTable = z.object({
  name: z.string().describe("Technical name of the table used for queries and operations"),
  catalog_name: z.string().describe("Catalog name"),
  schema_name: z.string().describe("Schema name"),
  data: zExperimentData.optional(),
  page: z.number().int(),
  pageSize: z.number().int(),
  totalPages: z.number().int(),
  totalRows: z.number().int(),
  filterEvaluatedAt: z
    .string()
    .datetime()
    .optional()
    .describe("UTC minute used to resolve rolling time filters for this read"),
  latestRowAt: z
    .string()
    .datetime()
    .nullable()
    .optional()
    .describe(
      "When the table's newest data reached the platform, read after this page rather than taken from the cached table listing, so no row in the page is newer. Set on paginated reads; null for an empty table or when it could not be read",
    ),
});

export const zExperimentDataTableList = z.array(zExperimentDataTable);

export const zExperimentDataResponse = zExperimentDataTableList;

// Single source of truth for all data column types used across frontend and backend

// Primitive Types Zod Schema
export const zExperimentColumnPrimitiveType = z.enum([
  // String types
  "STRING",
  "VARCHAR",
  "CHAR",
  // Numeric types - Integer
  "TINYINT",
  "SMALLINT",
  "INT",
  "BIGINT",
  "LONG", // Alias for BIGINT
  // Numeric types - Floating point
  "FLOAT",
  "DOUBLE",
  "REAL",
  "DECIMAL",
  "NUMERIC",
  // Boolean
  "BOOLEAN",
  // Date/Time
  "DATE",
  "TIMESTAMP",
  "TIMESTAMP_NTZ",
  // Binary
  "BINARY",
  // Semi-structured
  "VARIANT",
]);

export type ExperimentColumnPrimitiveType = z.infer<typeof zExperimentColumnPrimitiveType>;

// Export constants object for convenient access (backwards compatible)
export const ExperimentColumnPrimitiveType = zExperimentColumnPrimitiveType.enum;

// Well-known Type Strings
export const zExperimentAnnotationsColumnType = z.literal(
  "ARRAY<STRUCT<id: STRING, rowId: STRING, type: STRING, content: STRUCT<text: STRING, flagType: STRING>, createdBy: STRING, createdByName: STRING, createdAt: TIMESTAMP, updatedAt: TIMESTAMP>>",
);

export const zExperimentContributorColumnType = z.literal(
  "STRUCT<id: STRING, name: STRING, avatar: STRING>",
);

export const zExperimentDeviceColumnType = z.literal(
  "STRUCT<id: STRING, serial_number: STRING, owner: STRING, status: STRING, device_type: STRING>",
);

export type ExperimentAnnotationsColumnType = z.infer<typeof zExperimentAnnotationsColumnType>;
export type ExperimentContributorColumnType = z.infer<typeof zExperimentContributorColumnType>;
export type ExperimentDeviceColumnType = z.infer<typeof zExperimentDeviceColumnType>;

export const WellKnownColumnTypes = {
  ANNOTATIONS: zExperimentAnnotationsColumnType.value,
  CONTRIBUTOR: zExperimentContributorColumnType.value,
  DEVICE: zExperimentDeviceColumnType.value,
} as const;

export const zExperimentColumnInfo = z.object({
  name: z.string().describe("Column name"),
  type_text: z.string().describe("Full type definition string (e.g., 'ARRAY<STRUCT<...>>')"),
  type_name: z.string().describe("Base type category (e.g., primitive, array, map, struct types)"),
  position: z.number().int().describe("Column position in the table"),
  nullable: z.boolean().optional().describe("Whether the column can contain null values"),
  comment: z.string().optional().describe("Column description or comment"),
  type_json: z.string().optional().describe("JSON representation of complex types"),
  type_precision: z.number().int().optional().describe("Precision for numeric types"),
  type_scale: z.number().int().optional().describe("Scale for numeric types"),
  partition_index: z.number().int().optional().describe("Partition index if partitioned"),
});

export const zExperimentTableMetadata = z.object({
  identifier: z
    .string()
    .describe("Stable identifier: static table name, macro UUID, or upload table name"),
  tableType: z
    .enum(["static", "macro", "upload"])
    .describe("Whether this is a static table, a macro table, or a user-uploaded table"),
  displayName: z.string().describe("Human-readable display name of the table for UI"),
  totalRows: z.number().int().describe("Total number of rows in the table"),
  latestRowAt: z
    .string()
    .datetime()
    .nullable()
    .describe(
      "When the table's newest data reached the platform; for a macro result, when its source measurement did. Null for an empty table",
    ),
  schemaRevision: z
    .string()
    .nullable()
    .describe("Changes whenever the table's schema does, which can be after its rows changed"),
  contentRevision: z
    .string()
    .nullable()
    .optional()
    .describe(
      "Changes whenever the rows the table holds do, a row replaced in place included, in whatever order rows arrive. Only a listing the serving store answered carries one",
    ),
  defaultSortColumn: z.string().optional().describe("Default column to sort by in the UI"),
  errorColumn: z.string().optional().describe("Column name that contains error information if any"),
});

export const zExperimentTablesMetadataList = z.array(zExperimentTableMetadata);

export const zExperimentDataSource = z
  .enum(["warehouse", "store"])
  .describe(
    "Which source answered: the serving store, read afresh on every call, or the SQL warehouse, served from a short-lived cache",
  );

export const zExperimentTablesListing = z.object({
  headers: z.object({ "x-data-source": zExperimentDataSource }),
  body: zExperimentTablesMetadataList,
});

export const zExperimentTableVersion = zExperimentTableMetadata
  .pick({
    identifier: true,
    totalRows: true,
    latestRowAt: true,
    schemaRevision: true,
    contentRevision: true,
  })
  .extend({
    displayName: z
      .string()
      .nullable()
      .describe(
        "The name the store holds for the table, which for an upload is its newest upload's, so a listing showing another name is stale. Null for a table the platform names",
      ),
  });

export const zExperimentTablesEvent = z.discriminatedUnion("type", [
  z
    .object({ type: z.literal("changed"), tables: z.array(zExperimentTableVersion) })
    .describe(
      "Each table's row count, newest row and schema as the store holds them, sent when the stream opens and whenever they change",
    ),
  z
    .object({ type: z.literal("heartbeat") })
    .describe("Sent while nothing changes, so a client can tell a quiet stream from a dropped one"),
]);

export type ExperimentDataQuery = z.infer<typeof zExperimentDataQuery>;
export type ExperimentDistinctValuesQuery = z.infer<typeof zExperimentDistinctValuesQuery>;
export type ExperimentDistinctValuesResponse = z.infer<typeof zExperimentDistinctValuesResponse>;
export type ExperimentTableColumnsQuery = z.infer<typeof zExperimentTableColumnsQuery>;
export type ExperimentTableColumnsResponse = z.infer<typeof zExperimentTableColumnsResponse>;
export type ExperimentDataTable = z.infer<typeof zExperimentDataTable>;
export type ExperimentDataResponse = z.infer<typeof zExperimentDataResponse>;
export type ExperimentColumnInfo = z.infer<typeof zExperimentColumnInfo>;
export type ExperimentTableMetadata = z.infer<typeof zExperimentTableMetadata>;
export type ExperimentTablesMetadataList = z.infer<typeof zExperimentTablesMetadataList>;
export type ExperimentDataSource = z.infer<typeof zExperimentDataSource>;
export type ExperimentTablesListing = z.infer<typeof zExperimentTablesListing>;
export type ExperimentTableVersion = z.infer<typeof zExperimentTableVersion>;
export type ExperimentTablesEvent = z.infer<typeof zExperimentTablesEvent>;
