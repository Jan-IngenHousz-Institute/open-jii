import {
  ORDER_COLUMN_REQUIRED_MESSAGE,
  WellKnownColumnTypes,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import type { ExperimentDataFlagged } from "@repo/api/domains/experiment/data/experiment-data.schema";
import { isNumericType } from "@repo/api/transforms/column-type-utils";
import {
  filterDecimalType,
  isSinglePrecisionFilterType,
} from "@repo/api/transforms/numeric-filter-token";

import type { StoreMetadataSheet } from "../../../../../experiments/core/ports/serving-store.port";
import { aggregationOutputName } from "../../../databricks/services/query-builder/aggregation-output";
import type { NamedOutput } from "../../../databricks/services/query-builder/expressions/aggregation";
import { deviceLabel } from "../../../databricks/services/query-builder/expressions/device-label";
import {
  booleanExclusionLiterals,
  excludeList,
  exclusionKind,
  fixedPointLiteral,
  numericExclusionValues,
} from "../../../databricks/services/query-builder/expressions/filter";
import { numericStringOrdering } from "../../../databricks/services/query-builder/expressions/numeric-string-order";
import type { NumericStringKeys } from "../../../databricks/services/query-builder/expressions/numeric-string-order";
import { buildWindowSpec } from "../../../databricks/services/query-builder/expressions/window";
import { BaseQueryBuilder } from "../../../databricks/services/query-builder/query-builder.base";
import type {
  AggregateExpression,
  FilterCondition,
  FilterValue,
  QueryOrdering,
  TimeBucketUnit,
  WidthBucket,
} from "../../../databricks/services/query-builder/query-builder.types";
import { QueryBuilderInputError } from "../../../databricks/services/query-builder/query-builder.types";
import { FlattenedFields } from "../../../databricks/services/query-builder/schema/flattened-fields";
import type {
  FlattenedField,
  FlattenedSource,
} from "../../../databricks/services/query-builder/schema/flattened-fields";
import { VariantSchema } from "../../../databricks/services/query-builder/schema/variant-schema";
import type { VariantField } from "../../../databricks/services/query-builder/schema/variant-schema";
import { SparkDecimal } from "./spark-decimal";
import { SparkWidthBucket } from "./spark-width-bucket";
import type { DeviceParts, StoreColumn, StoreTable } from "./store-tables";

export type StoreOutputColumn = Pick<StoreColumn, "name" | "type" | "idOf" | "isPairText"> & {
  text?: { column: string; key?: string };
  /** An array the store holds as one, not as its JSON text, which it cannot make nullable. */
  isArray?: boolean;
};

/**
 * The columns the rows first kept are chosen by, each going up as Spark sorts a read, and whether
 * rows tied with the last are kept too.
 */
export interface FirstRows {
  order: string[];
  withTies: boolean;
}

/** The second table of an as-of read, one row per key and time. */
export interface StoreAsOfSecondary {
  sql: string;
  columns: (StoreOutputColumn & { decimalFilterAlias?: string })[];
  readsTable: boolean;
}

/** The names of the id lists a statement's WITH clause holds, which no payload field may take. */
const ORDER_IDS = "__order_ids";
const ORDER_RANKS = "__order_ranks";
const DEVICE_CLIENT_IDS = "__device_client_ids";
const DEVICE_SERIALS = "__device_serials";
const FLAGGED_ROW_IDS = "__flagged_row_ids";

/** The name each row of a counted aggregate carries its total under. */
export const TOTAL_ROWS = "__total_rows";

const CUSTOM_METADATA = "custom_metadata";

const STORE_SCALARS: Record<string, string> = {
  STRING: "String",
  BIGINT: "Int64",
  INT: "Int32",
  DOUBLE: "Float64",
  BOOLEAN: "Bool",
};

/** Spark keeps central moments; the store's plain spreads drift where values sit far from zero. */
const SAMPLE_SPREADS: Record<"std" | "var", string> = {
  std: "stddevSampStable",
  var: "varSampStable",
};

const INTEGER_TYPES = new Set(["BIGINT", "INT"]);

/** The functions whose output is one of the values they read. */
const PICKS = new Set(["min", "max", "latest", "earliest", "previous"]);

const OVERFLOW = "ARITHMETIC_OVERFLOW: a sum passes the range of its type";
const NOT_A_NUMBER = "CAST_INVALID_INPUT: text that holds no number cannot be read as a double";
const OUT_OF_RANGE = "NUMERIC_VALUE_OUT_OF_RANGE: a mean passes the range of its type";

/** Lag and row numbers count rows, so they see every row before this one, never its peers. */
const ROWS_SO_FAR = "ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW";

/** The names an as-of read gives its two tables and the second's own columns. */
const ASOF_PRIMARY = "__asof_primary";
const ASOF_SECONDARY = "__asof_secondary";
const ASOF_KEY = "__asof_key";
const ASOF_TIME = "__asof_time";
const ASOF_FOUND = "__asof_found";
const ASOF_LABEL = "__asof_label_";
const ASOF_DECIMAL_FILTER = "__asof_decimal_filter_";

/**
 * Reads one experiment table from the store's views in the warehouse's shape: the view's columns
 * under its names, and each payload field flattened as the variant builder flattens it. Filters
 * and sorts name the same columns and fields a warehouse read does, and compare as Spark compares.
 * It extends the warehouse's builder rather than copying it, so the filter operators, payload
 * field names and schema parsing a page depends on stay one implementation for both reads.
 */
export class StoreQueryBuilder extends BaseQueryBuilder {
  static readonly reservedNames: readonly string[] = [
    ORDER_IDS,
    ORDER_RANKS,
    DEVICE_CLIENT_IDS,
    DEVICE_SERIALS,
    FLAGGED_ROW_IDS,
  ];

  private experiment = "";
  private fromClause = "";
  /** The table a chart reads with FINAL, which an alias must come before. */
  private finalTable?: string;
  /** The table under the view a page reads. */
  private viewedTable?: string;
  /** An as-of read's second table, joined beside the rows every statement reads. */
  private matchedDecimalFilters = new Map<string, string>();
  private asOfJoin?: string;
  /** The columns its ON clause reads of these rows, which every statement that joins it reads. */
  private asOfColumns: string[] = [];
  private joinsTable = false;
  private firstRows?: FirstRows & { count: number };
  private columns: StoreColumn[] = [];
  /** The table's own array columns; a matched table's arrive as JSON text. */
  private arrayColumns = new Set<string>();
  private key: string[] = [];
  private payloadTexts: Partial<Record<string, string>> = {};
  private phoneAnnotations?: string;
  private takesCustomMetadata = false;
  private selectColumns?: string[];
  private variantColumns: FlattenedSource[] = [];
  private reservedColumns: string[] = [];
  private exceptColumns: string[] = [];
  private whereConditions: string[] = [];
  private scope: string[] = [];
  private filterColumns: string[] = [];
  // Each literal of an in list asks whether the list holds text, so it is found once per list.
  private readonly listsHoldingText = new WeakMap<(string | number)[], boolean>();
  /** The filters every stored copy of a row answers alike, which may run before FINAL merges them. */
  private keyConditions: string[] = [];
  /** The columns those filters narrow by; one the scope already holds, such as a chart of one macro
   *  filtered by that macro again, drops no row. */
  private keyFiltered: string[] = [];
  /** The key column the scope holds to one macro or upload table. */
  private heldKey?: string;
  /** That table as a filter on its column matches it, which drops none of the scope's rows. */
  private heldMatch?: string;
  private deviceSerials: [string, string | null][] = [];
  private flaggedRowIds?: string[];
  private sheets: (StoreMetadataSheet & {
    fields: ReadonlySet<string>;
    nestsObjects: boolean;
  })[] = [];
  private ordering?: QueryOrdering;
  private orderIds?: string[][];
  private limitValue?: number;
  private offsetValue?: number;
  private plotsValues = false;
  private countsAggregate = false;
  private rowNames = new Set<string>();
  private rowTypes = new Map<string, string>();
  private outputTypeOf?: (output: NamedOutput) => string | undefined;
  private rowIds = new Map<string, "contributor" | "device">();
  /** The rows' devices held as their key's JSON text, a matched table's. */
  private rowPairTexts = new Set<string>();
  private rowArrays = new Set<string>();
  /** Kept until a payload, a reserved name or a sheet changes them. */
  private fields?: Map<string, FlattenedField>;
  private expressions?: Map<string, string>;

  read(table: StoreTable, experimentId: string, identifier?: string): this {
    this.columnsOf(table, experimentId, identifier);
    this.viewedTable = table.table;
    return this.from(`${table.view}(experiment = ${this.experiment})`);
  }

  /**
   * A chart's read of the table itself, which reads only the payload paths it names where the
   * view would read whole payloads. The reader's row policy keeps it to the experiment the read
   * sends as its setting, and FINAL merges each row's copies, as the view does. Payload fields
   * read as the values a chart plots, not as the text a page shows.
   */
  readForChart(table: StoreTable, experimentId: string, identifier?: string): this {
    this.columnsOf(table, experimentId, identifier);
    this.scopeTo(`experiment_id = ${this.experiment}`);
    this.plotsValues = true;
    this.finalTable = table.table;
    return this.from(`${table.table} FINAL`);
  }

  /** Whether the statement names a table rather than a view, which the reader's row policy guards. */
  readsTables(): boolean {
    return (
      this.finalTable !== undefined || this.tableInPlaceOfView() !== undefined || this.joinsTable
    );
  }

  /**
   * The table a page's read takes in place of its view, with FINAL, where it filters, sorts or lists
   * the distinct values of a path into a JSON payload: through the view the store reads the whole
   * payload of every row to take one path. A page sorted up the key column its rows run along takes
   * it too, since only the table's own FINAL reads rows in the key's order; through the view the
   * store sorts every row. The reader's row policy keeps it to the experiment the read sends, as it
   * keeps a chart's.
   */
  private tableInPlaceOfView(): string | undefined {
    const sorted = this.ordering === undefined ? [] : [this.ordering.column];
    const listed = this.isDistinct ? this.outputColumns().map(({ name }) => name) : [];
    const namesPath = [...this.filterColumns, ...sorted, ...listed].some((name) =>
      this.isPayloadPath(name),
    );
    // FINAL reads no key in reverse order, so a page sorted down gains nothing from the table.
    const isPageUpKey =
      this.isSortedPage() && this.ordering?.direction !== "DESC" && this.sortsAlongKey();
    return namesPath || isPageUpKey ? this.viewedTable : undefined;
  }

  /** A field of a payload the store holds as JSON, or such a payload read whole as its value. */
  private isPayloadPath(name: string): boolean {
    const payload = this.flattenedFields().get(name)?.column ?? this.wholeVariant(name)?.column;
    return payload !== undefined && this.payloadTexts[payload] !== undefined;
  }

  /** What a statement reads its rows from: the view, or the table in its place. */
  private source(): string {
    const table = this.tableInPlaceOfView();
    return table === undefined ? this.fromClause : `${table} FINAL`;
  }

  /** The conditions with the read's experiment, where it reads the table in place of the view. */
  private scoped(conditions: string[]): string[] {
    return this.tableInPlaceOfView() === undefined
      ? conditions
      : [...conditions, `experiment_id = ${this.experiment}`];
  }

  private columnsOf(table: StoreTable, experimentId: string, identifier?: string): void {
    this.experiment = this.escapeValue(experimentId);
    this.columns = table.columns;
    this.arrayColumns = new Set(
      table.columns.flatMap(({ name, type }) => (type.startsWith("ARRAY<") ? [name] : [])),
    );
    this.key = table.key;
    this.payloadTexts = table.payloadTexts ?? {};
    this.phoneAnnotations = table.phoneAnnotations;
    this.takesCustomMetadata = table.takesCustomMetadata ?? false;
    this.reservedColumns.push(...StoreQueryBuilder.reservedNames);
    this.forgetFields();
    if (table.identifierColumn !== undefined && identifier !== undefined) {
      const value = this.escapeValue(identifier);
      // The store narrows by its key only where a condition names the key's own expression.
      this.heldKey = `ifNull(${table.identifierColumn}, '')`;
      this.scopeTo(`${this.heldKey} = ${value}`);
      this.heldMatch = `${table.identifierColumn} = ${value}`;
    }
  }

  select(columns?: string[]): this {
    if (columns && columns.length > 0) {
      this.selectColumns = columns;
    }
    return this;
  }

  from(source: string): this {
    this.fromClause = source;
    return this;
  }

  parseVariant(column: string, schema: string, suffix = column): this {
    this.variantColumns.push({ column, schema, suffix });
    this.forgetFields();
    return this;
  }

  reserve(columns: string[]): this {
    this.reservedColumns.push(...columns);
    this.forgetFields();
    return this;
  }

  except(columns: string[]): this {
    this.exceptColumns.push(...columns);
    return this;
  }

  /** Each registered device's client id with the serial number its label shows, or none; any
   *  other device reads none. */
  serialNumbers(serials: [string, string | null][]): this {
    this.deviceSerials = serials;
    return this;
  }

  /** The experiment's metadata sheets, oldest first, which a read of custom metadata joins. */
  metadataSheets(sheets: StoreMetadataSheet[]): this {
    this.sheets = sheets.map((sheet) => {
      const fields = sheet.schema === null ? [] : VariantSchema.topLevelFields(sheet.schema);
      return {
        ...sheet,
        fields: new Set(fields.map(({ name }) => name)),
        nestsObjects: fields.some(({ type }) => /OBJECT<|VARIANT/.test(type)),
      };
    });
    this.forgetFields();
    return this;
  }

  /**
   * Reads only the rows first in `order`, found by their keys over the key and order columns alone,
   * as a sorted page finds its rows; the rest of each row is read for those rows only.
   */
  keepFirst(rows: FirstRows, count: number): this {
    this.firstRows = { ...rows, count };
    return this;
  }

  /** Writes a statement over another's rows, whose contributors and devices are held as ids. */
  over(columns: StoreOutputColumn[]): this {
    this.rowNames = new Set(columns.map(({ name }) => name));
    this.rowTypes = new Map(columns.map(({ name, type }) => [name, type]));
    this.rowIds = new Map(
      columns.flatMap(({ name, idOf }) => (idOf === undefined ? [] : [[name, idOf]])),
    );
    this.rowPairTexts = new Set(
      columns.flatMap(({ name, isPairText }) => (isPairText === true ? [name] : [])),
    );
    this.rowArrays = new Set(
      columns.flatMap(({ name, isArray }) => (isArray === true ? [name] : [])),
    );
    return this;
  }

  /** Over another's rows a contributor is its id, and a device the pair of its key and label. */
  escapeIdentifier(identifier: string): string {
    const [name, path] = this.structPath(identifier);
    const idOf = this.rowIdOf(identifier);

    const isContributorId = idOf === "contributor" && path === "id";
    if (isContributorId) {
      return this.quoteName(name);
    }
    const isSerialNumber = idOf === "device" && path === "serial_number";
    if (isSerialNumber) {
      return this.rowDevicePart(name, this.quoteName(name), 2);
    }
    return super.escapeIdentifier(identifier);
  }

  /**
   * Over another's rows, a path into a contributor or a device as a column of its own: the id or
   * the label, the only fields the store holds.
   */
  rowField(path: string): string {
    const [, field] = this.structPath(path);
    const idOf = this.rowIdOf(path);
    const isHeldField =
      (idOf === "contributor" && field === "id") ||
      (idOf === "device" && field === "serial_number");
    if (!isHeldField) {
      throw new QueryBuilderInputError(`The store cannot read '${path}'`);
    }
    return this.escapeIdentifier(path);
  }

  /** A row's device key, its first part, or its label, its second, from its tuple or JSON text. */
  private rowDevicePart(name: string, sql: string, part: 1 | 2): string {
    return this.rowPairTexts.has(name)
      ? `JSONExtract(${sql}, ${part}, 'Nullable(String)')`
      : `tupleElement(${sql}, ${part})`;
  }

  where(condition: string): this {
    this.whereConditions.push(condition);
    return this;
  }

  /**
   * A condition every statement that reads the table repeats: its experiment, where it reads the
   * table itself, and its table among the experiment's. The reader's row policy keeps a read to
   * its experiment too; the statement does not lean on it.
   */
  private scopeTo(condition: string): this {
    this.scope.push(condition);
    return this.where(condition);
  }

  override filter(condition: FilterCondition): this {
    this.filterColumns.push(condition.column);
    if (this.isAnsweredByKey(condition)) {
      const keyCondition = this.buildFilterCondition(condition);
      this.keyConditions.push(keyCondition);
      const isScoped = keyCondition === this.heldMatch;
      if (!isScoped) {
        this.keyFiltered.push(this.columnExpression(condition.column));
      }
    }
    return super.filter(condition);
  }

  /**
   * Whether every stored copy of a row answers the filter alike. PREWHERE runs before FINAL merges
   * the copies, so a filter on anything else could keep a copy a newer one replaced
   * (https://clickhouse.com/docs/sql-reference/statements/select/prewhere). A column of the sorting
   * key is the same in each copy. Nullable text is in the key as ifNull(column, ''), so copies may
   * differ between null and '', which only a match with other text answers alike.
   */
  private isAnsweredByKey({
    column,
    operator,
    value,
    contributorPseudonymSalt,
  }: FilterCondition): boolean {
    if (contributorPseudonymSalt !== undefined) {
      return false;
    }
    const expression = this.columnExpression(column);
    if (this.key.includes(expression)) {
      return true;
    }

    const isNullableKeyText = this.key.includes(`ifNull(${expression}, '')`);
    const isMatch = operator === "equals" || operator === "in";
    const matched = Array.isArray(value) ? value : [value];
    const isOtherText = matched.every((item) => typeof item === "string" && item !== "");
    return isNullableKeyText && isMatch && isOtherText;
  }

  /**
   * Keeps the rows with a flag, or the rows without one. A flag counts whether the phone recorded
   * it with the measurement or someone added it afterwards, as `addedRowIds` from Postgres say.
   */
  flagged(kind: ExperimentDataFlagged, addedRowIds: string[]): this {
    this.flaggedRowIds = addedRowIds;
    // A set the store builds once; has() would search the whole list for every row.
    const added = `toString(id) IN (SELECT arrayJoin(${FLAGGED_ROW_IDS}))`;
    const flaggedCondition =
      this.phoneAnnotations === undefined
        ? added
        : `(${added} OR arrayExists(annotation -> tupleElement(annotation, 'type') = 'flag', ${this.phoneAnnotations}))`;
    return this.where(kind === "only" ? flaggedCondition : `NOT ${flaggedCondition}`);
  }

  /**
   * `idOrder` sorts by what the store does not hold, a contributor's name or a device's registry
   * id, by the place of the group holding each row's id; names never enter a query, whose text the
   * store logs.
   */
  orderBy(ordering: QueryOrdering, idOrder?: string[][]): this {
    this.ordering = ordering;
    return this.idOrder(idOrder);
  }

  idOrder(ids: string[][] | undefined): this {
    this.orderIds = ids;
    return this;
  }

  limit(value: number): this {
    this.limitValue = value;
    return this;
  }

  offset(value: number): this {
    this.offsetValue = value;
    return this;
  }

  /** Counts an aggregate's rows onto each of them, under `TOTAL_ROWS`, before it sorts and stops. */
  countAggregateRows(): this {
    this.countsAggregate = true;
    return this;
  }

  columnExpression(column: string): string {
    const field = this.fieldExpressions().get(column);
    if (field !== undefined) {
      return field;
    }

    const [name, path] = this.structPath(column);
    const base = this.baseColumn(name);
    if (path === undefined) {
      return base.expression;
    }

    const isContributorId = base.idOf === "contributor" && path === "id";
    if (isContributorId) {
      return base.expression;
    }
    const isSerialNumber = base.idOf === "device" && path === "serial_number";
    if (isSerialNumber) {
      return this.devicePartsOf(base).label;
    }
    throw new QueryBuilderInputError(`The store cannot read '${column}'`);
  }

  override filterColumnExpression(filter: FilterCondition): string {
    const { column, operator } = filter;
    if (operator !== "not_in") return this.columnExpression(column);

    const exact = this.matchedDecimalFilters.get(column) ?? this.decimalFieldPredicate(column);
    if (exact !== undefined) return exact;

    const whole = this.flattenedFields().has(column) ? undefined : this.wholeVariant(column);
    if (whole) {
      const decimal = SparkDecimal.of(this.variantCastType(whole.schema));
      const text = this.payloadTexts[column];
      if (text && decimal) {
        return this.payloadDecimal(text, text, `${column}._value`, decimal);
      }
      return this.wholeColumn(whole);
    }
    return this.columnExpression(column);
  }

  /** A literal of the column's own type: the store compares no text with a number, and reads a
   *  time only in its own format. Text compared with a payload's number reads as Spark casts it,
   *  so text that holds no number matches no row, as on the warehouse; a number listed with that
   *  text reads as a double, as the column then does. */
  filterLiteral(
    column: string,
    value: Exclude<FilterValue, (string | number)[]>,
    compared: FilterValue = value,
  ): string {
    const type = this.typeOf(column);
    const isTime = type === "TIMESTAMP" || type === "DATE";
    if (isTime && typeof value !== "string") {
      throw new QueryBuilderInputError(`'${column}' is compared with a time given as text`);
    }
    const isTextAgainstNumber = isNumericType(type) && typeof value === "string";
    const isField = this.flattenedFields().has(column);
    if (isTextAgainstNumber && isField) {
      return this.textAsDouble(this.escapeValue(value));
    }
    if (isTextAgainstNumber && !this.readsAsNumber(value, type)) {
      throw new QueryBuilderInputError(`'${column}' is compared with a number`);
    }
    if (typeof value === "string" && type === "TIMESTAMP") {
      return `parseDateTime64BestEffortOrNull(${this.escapeValue(value)}, 6, 'UTC')`;
    }
    if (typeof value === "string" && type === "DATE") {
      return `toDate(parseDateTime64BestEffortOrNull(${this.escapeValue(value)}, 6, 'UTC'))`;
    }
    if (typeof value !== "string" && type === "STRING") {
      return this.escapeValue(String(value));
    }
    if (typeof value === "number" && this.isComparedAsDouble(column, compared)) {
      return `toFloat64(${this.escapeScalarValue(value)})`;
    }

    // Spark reads a plain number as a decimal literal, which it compares with a decimal exactly;
    // the store would read a Float64 and compare the decimal through an inexact conversion.
    const text = typeof value === "number" ? String(value) : "";
    const isDecimalAgainstPlainNumber =
      VariantSchema.decimalOf(type) !== null && /^-?\d+(\.\d+)?$/.test(text);
    if (isDecimalAgainstPlainNumber) {
      const [, fraction = ""] = text.split(".");
      return `toDecimal256(${this.escapeValue(text)}, ${fraction.length})`;
    }
    return this.escapeScalarValue(value);
  }

  exclusionCondition(columnSql: string, column: string, values: (string | number)[]): string {
    const whole = this.flattenedFields().has(column) ? undefined : this.wholeVariant(column);
    const type = (whole ? this.variantCastType(whole.schema) : this.typeOf(column))
      .toUpperCase()
      .replaceAll(" ", "");
    const kind = exclusionKind(type, column);
    if (kind === "boolean") return excludeList(columnSql, booleanExclusionLiterals(values));
    if (kind === "text") {
      return excludeList(
        columnSql,
        values.map((value) => this.escapeValue(String(value))),
      );
    }

    const decimal = filterDecimalType(type);
    const singlePrecision = isSinglePrecisionFilterType(type);
    const literals = numericExclusionValues(type, values).map(({ value, mantissa, scale }) => {
      if (decimal) {
        const text = this.escapeValue(fixedPointLiteral(mantissa, scale));
        return `toDecimal256(${text}, ${decimal.scale})`;
      }
      if (singlePrecision) return `toFloat32(${this.escapeValue(String(value))})`;
      return this.escapeScalarValue(value);
    });
    const normalized = singlePrecision
      ? `toFloat32(toFloat32OrNull(toString(${columnSql})) + 0)`
      : type === "DOUBLE"
        ? `(${columnSql} + 0)`
        : columnSql;
    return excludeList(normalized, literals);
  }

  /** Spark compares a payload's integer or decimal with text as two doubles, so text past 2^53
   *  matches every integer that rounds to its double; the store compares them the same way. */
  comparedColumn(columnSql: string, column: string, value: FilterValue): string {
    return this.isComparedAsDouble(column, value) ? `toFloat64(${columnSql})` : columnSql;
  }

  private isComparedAsDouble(column: string, value: FilterValue): boolean {
    const field = this.flattenedFields().get(column);
    const type = this.variantCastType(field?.field.type ?? "");
    const isNumberField = type === "BIGINT" || VariantSchema.decimalOf(type) !== null;
    return isNumberField && this.holdsText(value);
  }

  private holdsText(value: FilterValue): boolean {
    if (!Array.isArray(value)) {
      return typeof value === "string";
    }
    const known = this.listsHoldingText.get(value);
    if (known !== undefined) {
      return known;
    }
    const holdsText = value.some((item) => typeof item === "string");
    this.listsHoldingText.set(value, holdsText);
    return holdsText;
  }

  /** The store reads text as a number column's value only as plain digits, with a fraction where
   *  the type holds one. */
  private readsAsNumber(text: string, type: string): boolean {
    return this.isIntegerType(type) ? /^-?\d+$/.test(text) : /^-?\d+(\.\d+)?$/.test(text);
  }

  /** Integers leave the store as text, since an id or a sum may pass 2^53. */
  isIntegerType(type: string): boolean {
    return INTEGER_TYPES.has(type);
  }

  /** A decimal reads as text at its scale, as its cell shows it: 5 at scale 2 is 5.00. */
  textOf(columnSql: string, column: string): string {
    const decimal = VariantSchema.decimalOf(this.typeOf(column));
    return decimal === null
      ? `toString(${columnSql})`
      : `toDecimalString(${columnSql}, ${decimal.scale})`;
  }

  contributorPseudonym(idSql: string, salt: string): string {
    const prefix = this.escapeValue(`${salt}:`);
    return `concat('Contributor-', substring(hex(SHA256(concat(${prefix}, ${idSql}))), 1, 6))`;
  }

  /** Spark truncates in its UTC session and gives a time even for a date, a week from Monday. */
  buildTimeBucketExpression(column: string, unit: TimeBucketUnit): { sql: string; alias: string } {
    const instant = this.instantOf(this.escapeIdentifier(column));
    return {
      sql: `toDateTime64(dateTrunc('${unit}', ${instant}), 6, 'UTC')`,
      alias: aggregationOutputName({ column, timeBucket: unit }),
    };
  }

  buildWidthBucketExpression(
    column: string,
    bucket: WidthBucket,
    alias?: string,
  ): { sql: string; alias: string } {
    const escaped = this.escapeIdentifier(column);
    const position =
      bucket.scale === "time" ? `toUnixTimestamp64Milli(${this.instantOf(escaped)})` : escaped;
    // A contributor's or device's field, which no row type names, is text.
    const division = new SparkWidthBucket(this.rowTypes.get(column) ?? "STRING", bucket);
    return {
      sql: division.sql(position),
      alias: aggregationOutputName({ column, widthBucket: bucket, alias }),
    };
  }

  buildAggregateExpression(agg: AggregateExpression): { sql: string; alias: string } {
    const alias = this.aggregateAlias(agg);
    const column = agg.column === "*" ? "*" : this.escapeIdentifier(agg.column);
    // Over values that may be null an empty input gives null, as Spark's does, not the store's zero.
    const value = `toNullable(${column})`;
    const number = () =>
      agg.column === "*" ? value : `toNullable(${this.numeric(agg.column, column)})`;

    switch (agg.function) {
      case "sum":
        return {
          sql: this.checkedSum(agg.column, `sum(${this.summand(agg.column, column)})`),
          alias,
        };
      case "avg": {
        const decimal = SparkDecimal.of(this.rowTypes.get(agg.column) ?? "");
        return {
          sql:
            decimal === null
              ? `avg(${number()})`
              : this.decimalAverage(agg.column, column, decimal),
          alias,
        };
      }
      case "min":
      case "max": {
        const isDouble = this.rowTypes.get(agg.column) === "DOUBLE";
        if (isDouble) {
          return { sql: this.extremeOfDoubles(agg.function, column), alias };
        }
        const rank = this.sparkRankOf(agg.column, column);
        if (rank === undefined) {
          return { sql: `${agg.function}(${value})`, alias };
        }
        // Picked by its rank, as latest picks by its order, so a group with none gives null.
        const pick = agg.function === "max" ? "argMaxIf" : "argMinIf";
        const picked = this.nullableValue(agg.column, column);
        return {
          sql: `tupleElement(${pick}(tuple(${picked}), ${rank}, ${picked} IS NOT NULL), 1)`,
          alias,
        };
      }
      case "count":
        return { sql: agg.column === "*" ? "count()" : `count(${column})`, alias };
      case "count_distinct":
        return { sql: `count(DISTINCT ${this.groupKey(agg.column)})`, alias };
      case "std":
      case "var":
        // Spark's sample spreads are null below two values, where the store's are NaN.
        return {
          sql: `if(count(${number()}) > 1, ${SAMPLE_SPREADS[agg.function]}(${number()}), NULL)`,
          alias,
        };
      case "corr": {
        if (agg.secondColumn === undefined) {
          throw new QueryBuilderInputError(
            "buildAggregateExpression: 'corr' requires a secondColumn",
          );
        }
        const pair = [agg.column, agg.secondColumn].map((name) => ({
          name,
          sql: this.numeric(name, this.escapeIdentifier(name)),
        }));
        const corr = `corrStable(${pair.map(({ sql }) => `toNullable(${sql})`).join(", ")})`;
        // Below two pairs or over a constant series there is no correlation, so no value; but a
        // pair holding NaN or an infinity makes Spark's NaN. Text reads as a double.
        const doubles = pair.filter(({ name }) =>
          ["DOUBLE", "STRING"].includes(this.rowTypes.get(name) ?? ""),
        );
        if (doubles.length === 0) {
          return { sql: `if(isFinite(${corr}), ${corr}, NULL)`, alias };
        }
        const isUnbounded = doubles.map(({ sql }) => `NOT isFinite(${sql})`).join(" OR ");
        const isPair = pair.map(({ sql }) => `${sql} IS NOT NULL`).join(" AND ");
        return {
          sql: `multiIf(countIf(${isPair} AND (${isUnbounded})) > 0, nan, isFinite(${corr}), ${corr}, NULL)`,
          alias,
        };
      }
      case "latest":
      case "earliest": {
        // The value rides in a tuple, which is never null, so a null value at the newest key is
        // the answer as it is for Spark's MAX_BY, instead of a row the store skips.
        const orderColumn = this.orderColumnOf(agg);
        const order = this.escapeIdentifier(orderColumn);
        // Spark ranks NaN above every number, where the store's comparison ranks it nowhere.
        const ranks =
          this.rowTypes.get(orderColumn) === "DOUBLE" ? [`isNaN(${order})`, order] : [order];
        const keys = agg.tieBreaker ? [...ranks, this.escapeIdentifier(agg.tieBreaker)] : ranks;
        const key = keys.length === 1 ? order : `tuple(${keys.join(", ")})`;
        const pick = agg.function === "latest" ? "argMaxIf" : "argMinIf";
        const picked = this.nullableValue(agg.column, column);
        return {
          sql: `tupleElement(${pick}(tuple(${picked}), ${key}, ${order} IS NOT NULL), 1)`,
          alias,
        };
      }
      case "cumsum":
        throw new QueryBuilderInputError(
          "buildAggregateExpression: cumsum is a window function, route through buildCumsumExpression",
        );
      case "previous":
      case "change_from_previous":
      case "row_number":
        throw new QueryBuilderInputError("Row windows must use the window-only query path");
    }
  }

  /** A running sum grouped first by device accumulates in the order Spark sorts its struct. */
  buildCumsumExpression(
    agg: AggregateExpression,
    opts: { orderBy: string; orderColumn?: string; grouped: boolean },
  ): { sql: string; alias: string } {
    const value = (() => {
      if (agg.column === "*") {
        return opts.grouped ? "count()" : "1";
      }
      const summand = this.summand(agg.column, this.escapeIdentifier(agg.column));
      return opts.grouped ? `sum(${summand})` : summand;
    })();
    const order =
      opts.orderColumn === undefined
        ? `${opts.orderBy} ASC NULLS FIRST`
        : this.aggregateOrdering(opts.orderBy, { column: opts.orderColumn, direction: "ASC" });
    const running = `sum(${value}) OVER (ORDER BY ${order})`;
    return {
      sql:
        agg.column === "*"
          ? running
          : this.checkedSum(agg.column, running, { addsGroupSums: opts.grouped }),
      alias: this.aggregateAlias(agg),
    };
  }

  buildRowWindowExpression(item: AggregateExpression): { sql: string; alias: string } {
    const alias = this.aggregateAlias(item);
    const order = this.escapeIdentifier(this.orderColumnOf(item));
    const window = `OVER (${buildWindowSpec(item, this)} ${ROWS_SO_FAR})`;
    const result = (sql: string) => ({
      sql: `CASE WHEN ${order} IS NULL THEN NULL ELSE ${sql} END`,
      alias,
    });
    if (item.function === "row_number") {
      return result(`row_number() ${window}`);
    }

    const column = this.escapeIdentifier(item.column);
    const previous = `lagInFrame(${this.nullableValue(item.column, column)}) ${window}`;
    if (item.function === "previous") {
      return result(previous);
    }
    const type = item.valueType?.trim().toUpperCase();
    if (type === undefined || isNumericType(type)) {
      return result(`(${column} - ${previous})`);
    }
    const isTime = type === "TIMESTAMP" || type === "TIMESTAMP_NTZ" || type === "DATE";
    if (!isTime) {
      throw new QueryBuilderInputError(
        "Change from previous requires a numeric, timestamp or date column",
      );
    }
    const micros = (sql: string) => `toUnixTimestamp64Micro(${sql})`;
    const instant = this.instantOf(column);
    const before = `lagInFrame(toNullable(${instant})) ${window}`;
    return result(`(${micros(instant)} - ${micros(before)}) / 1e6`);
  }

  /**
   * Spark sorts a device's struct by its registry id, which only the ids in the order carry, and a
   * contributor by name in the order of its ids; nulls go first going up and last going down.
   */
  aggregateOrdering(
    target: string,
    { column, direction = "ASC" }: QueryOrdering,
    output?: NamedOutput,
  ): string {
    // A device or a list an output picks leaves as JSON text, without the rank Spark sorts it by.
    const picked = output?.kind === "aggregate" ? output.item : undefined;
    const isPick = picked !== undefined && PICKS.has(picked.function);
    const isRankedApart =
      picked !== undefined &&
      (this.isWholeDevice(picked.column) ||
        (this.rowTypes.get(picked.column) ?? "").startsWith("ARRAY<"));
    if (isPick && isRankedApart) {
      throw new QueryBuilderInputError(
        `The store cannot sort by '${column}', a device or a list it picked`,
      );
    }

    const nulls = direction === "ASC" ? "NULLS FIRST" : "NULLS LAST";
    const idOrder = this.orderIds;
    // An output sorts as itself, not as an input column its name shadows; only a group keeps the
    // ids of the column it groups.
    const group = output?.kind === "group" ? output.item : undefined;
    const isPlainGroup =
      group !== undefined && group.timeBucket === undefined && group.widthBucket === undefined;
    const grouped = isPlainGroup ? group.column : undefined;
    const source = output === undefined ? column : grouped;
    const [name, path] = this.structPath(source ?? column);
    const idOf = source === undefined ? undefined : this.rowIdOf(source);

    const isWholeDevice = idOrder !== undefined && idOf === "device" && path === undefined;
    if (isWholeDevice) {
      const key = this.rowDevicePart(name, target, 1);
      const label = this.rowDevicePart(name, target, 2);
      return `${this.orderPlace(key)} ${direction} ${nulls}, ${label} ${direction} ${nulls}`;
    }
    const isContributorName = idOrder !== undefined && idOf === "contributor" && path === "name";
    if (isContributorName) {
      return `${this.orderPlace(this.quoteName(name))} ${direction} ${nulls}`;
    }
    const type = output === undefined ? this.rowTypes.get(column) : this.outputTypeOf?.(output);
    return this.nanApart(target, type, `${direction} ${nulls}`);
  }

  /**
   * Under prefer_column_name_to_alias the store reads a name in the aggregate's own ORDER BY as a
   * column of the rows it reads, where they hold one, before the aggregate's output of that name.
   * Around the aggregate only its outputs have names, so it sorts and pages there, and a window
   * there counts every row the aggregate holds before its limit.
   */
  sortedAggregate(statement: string, clauses: string): string {
    const total = this.countsAggregate ? `, count() OVER () AS ${this.quoteName(TOTAL_ROWS)}` : "";
    return clauses === "" && total === ""
      ? statement
      : `SELECT *${total} FROM (${statement})${clauses}`;
  }

  /** Spark groups and counts every NaN as one value, and -0.0 as 0.0. */
  groupKey(column: string): string {
    const key = this.escapeIdentifier(column);
    return this.rowTypes.get(column) === "DOUBLE" ? this.sameDoubles(key) : key;
  }

  /**
   * A double as one value for each value Spark tells apart: every NaN, and -0.0 as 0.0. The store's
   * hashes, which group and join by, tell their bits apart.
   */
  private sameDoubles(sql: string): string {
    return `multiIf(isNaN(${sql}), nan, ${sql} = 0, 0.0, ${sql})`;
  }

  /** The key an as-of read matches by, a double's as Spark joins on it. */
  private matchKey(column: string): string {
    const key = this.columnExpression(column);
    return this.typeOf(column) === "DOUBLE" ? this.sameDoubles(key) : key;
  }

  /** The type each output of a statement over these rows takes, which its sort depends on. */
  outputTypes(typeOf: (output: NamedOutput) => string | undefined): this {
    this.outputTypeOf = typeOf;
    return this;
  }

  /**
   * A value a pick or a lag can leave null, as Spark's do. The store cannot make a device's tuple
   * or an array nullable, so those travel as their JSON text, a device as a matched one does.
   */
  private nullableValue(name: string, sql: string): string {
    const isDeviceTuple = this.rowIds.get(name) === "device" && !this.rowPairTexts.has(name);
    const isText = isDeviceTuple || this.rowArrays.has(name);
    return isText ? `toNullable(toJSONString(${sql}))` : `toNullable(${sql})`;
  }

  /**
   * A whole device or a list as a key the store ranks as Spark's MIN and MAX compare them, or none
   * for a value the store's own min and max rank alike. A device's struct opens with its registry
   * id, so it ranks by its place in the order the read sends, an unregistered one first, and then
   * by its label. A list ranks item by item, a shorter one before any it opens.
   */
  private sparkRankOf(name: string, sql: string): string | undefined {
    const [base] = this.structPath(name);
    if (this.isWholeDevice(name)) {
      if (this.orderIds === undefined) {
        throw new QueryBuilderInputError(
          `The least or greatest of '${name}' needs the registry's order`,
        );
      }
      const key = this.rowDevicePart(base, sql, 1);
      const label = this.rowDevicePart(base, sql, 2);
      return `tuple(isNotNull(${key}), ${this.rowOrderPlace(key)}, ${this.nullsFirst(label)})`;
    }

    const type = this.rowTypes.get(name) ?? "";
    if (!type.startsWith("ARRAY<")) {
      return undefined;
    }
    // The warehouse ranks the phone's annotations with those added on the web, which the store lacks.
    if (type === WellKnownColumnTypes.ANNOTATIONS) {
      throw new QueryBuilderInputError(
        `The least or greatest of '${name}' needs the annotations added on the web, which the store does not hold`,
      );
    }
    if (this.rowArrays.has(name)) {
      return this.listRank(sql, type);
    }
    // Any other list is its JSON text, which reads back only as a list of plain values.
    const element = type.slice("ARRAY<".length, -1);
    const isPlainValue = element in STORE_SCALARS;
    if (!isPlainValue) {
      throw new QueryBuilderInputError(`The store cannot order the lists of '${name}'`);
    }
    const items = `JSONExtract(assumeNotNull(${sql}), ${this.escapeValue(`Array(Nullable(${STORE_SCALARS[element]}))`)})`;
    return this.listRank(items, type);
  }

  /** Over another's rows, a device whole rather than a path into it. */
  private isWholeDevice(name: string): boolean {
    const [, path] = this.structPath(name);
    return this.rowIdOf(name) === "device" && path === undefined;
  }

  /** Spark ranks a null item or field below every value, a struct field by field. */
  private listRank(sql: string, type: string, depth = 0): string {
    if (type.startsWith("ARRAY<")) {
      const item = `__item_${depth}`;
      const element = type.slice("ARRAY<".length, -1);
      return `arrayMap(${item} -> ${this.listRank(item, element, depth + 1)}, ${sql})`;
    }
    if (!VariantSchema.isObject(type)) {
      return this.nullsFirst(sql);
    }
    const fields = VariantSchema.topLevelFields(type).map((field) =>
      this.listRank(`tupleElement(${sql}, ${this.escapeValue(field.name)})`, field.type, depth),
    );
    return `tuple(${fields.join(", ")})`;
  }

  /** The store's own comparison leaves a null out of a tuple's or a list's ranking. */
  private nullsFirst(sql: string): string {
    return `tuple(isNotNull(${sql}), ${sql})`;
  }

  /**
   * What a sum adds up: a whole number as an Int128 and a decimal in the store's widest decimal,
   * which hold any sum past Spark's type, so the store never wraps before Spark fails.
   */
  private summand(name: string, sql: string): string {
    const type = this.rowTypes.get(name) ?? "";
    const decimal = SparkDecimal.of(type);
    if (decimal !== null) {
      return `toNullable(toDecimal256(${sql}, ${decimal.scale}))`;
    }
    const number = this.numeric(name, sql);
    return this.isIntegerType(type) ? `toNullable(toInt128(${number}))` : `toNullable(${number})`;
  }

  /**
   * What arithmetic reads of a column: text as Spark casts it to a double. Spark's ANSI mode fails
   * the read on text that holds no number, CAST_INVALID_INPUT, and so does the read here. A list, a
   * payload, a time, a contributor or a device holds no number to read.
   */
  private numeric(name: string, sql: string): string {
    const type = this.rowTypes.get(name) ?? "";
    const holdsNumber = isNumericType(type) || type === "STRING" || type === "BOOLEAN";
    if (!holdsNumber) {
      throw new QueryBuilderInputError(
        `The store cannot read '${name}' as a number: it holds no number or text`,
      );
    }
    if (type !== "STRING") {
      return sql;
    }
    const number = this.textAsDouble(sql);
    return this.unless(`${sql} IS NOT NULL AND ${number} IS NULL`, number, NOT_A_NUMBER);
  }

  /**
   * A sum in Spark's type, a BIGINT or a decimal ten digits wider than its column, twenty for a
   * running sum of groups' sums. Spark's ANSI mode fails a sum that passes it with
   * ARITHMETIC_OVERFLOW, and so does the read here.
   */
  private checkedSum(name: string, total: string, { addsGroupSums = false } = {}): string {
    const type = this.rowTypes.get(name) ?? "";
    const decimal = SparkDecimal.of(type);
    if (decimal !== null) {
      const sum = addsGroupSums ? decimal.sum().sum() : decimal.sum();
      const isPastType = `ifNull(abs(${total}) >= toDecimal256('${sum.overflow}', 0), 0)`;
      return this.unless(isPastType, total, OVERFLOW);
    }
    if (!this.isIntegerType(type)) {
      return total;
    }
    const long = `accurateCastOrNull(${total}, 'Int64')`;
    return this.unless(`${total} IS NOT NULL AND ${long} IS NULL`, long, OVERFLOW);
  }

  /** The value, or the store's throwIf, which fails the read with `error`, where `isFailed` holds. */
  private unless(isFailed: string, value: string, error: string): string {
    return `if(throwIf(${isFailed}, ${this.escapeValue(error)}) = 0, ${value}, NULL)`;
  }

  /**
   * Spark averages a decimal exactly: its sum divided by the count once, rounded half up at AVG's
   * scale, and its ANSI mode fails a mean that AVG's type cannot hold. The store's avg would go
   * through a double. Its division cuts at the dividend's scale, so it divides at one digit more,
   * which rounds the same.
   */
  private decimalAverage(name: string, column: string, decimal: SparkDecimal): string {
    const average = decimal.average();
    const count = `count(${column})`;
    const total = this.checkedSum(name, `sum(${this.summand(name, column)})`);
    const sum = `toDecimal256(${total}, ${average.scale + 1})`;
    const divided = `divide(${sum}, toDecimal256(greatest(${count}, 1), 0))`;
    const mean = `round(${divided}, ${average.scale})`;
    const isPastType = `ifNull(abs(${mean}) >= toDecimal256('${average.overflow}', 0), 0)`;
    return `if(${count} = 0, NULL, ${this.unless(isPastType, mean, OUT_OF_RANGE)})`;
  }

  /**
   * Spark ranks NaN above every number, so a max over any NaN is NaN and a min is NaN only where
   * every value is; the store's own would depend on the order the rows come in.
   */
  private extremeOfDoubles(fn: "min" | "max", column: string): string {
    const numbers = `${fn}If(toNullable(${column}), NOT isNaN(${column}))`;
    const hasNaN = `countIf(isNaN(${column})) > 0`;
    return fn === "max"
      ? `if(${hasNaN}, nan, ${numbers})`
      : `ifNull(${numbers}, if(${hasNaN}, nan, NULL))`;
  }

  /** Spark sorts NaN above every number; the store would put it beside the nulls. */
  private nanApart(target: string, type: string | undefined, order: string): string {
    return type === "DOUBLE"
      ? `isNaN(${target}) ${order}, ${target} ${order}`
      : `${target} ${order}`;
  }

  buildOver(statement: string): string {
    return this.joinClauses([this.withClause(), statement]);
  }

  /**
   * The rows as values a statement over them computes with, every filter applied: numbers as
   * numbers, a payload field from its JSON, a contributor as its id, and a device as the key the
   * warehouse groups its struct by.
   */
  buildValues(): string {
    const outputs = this.outputColumns();
    const projection = outputs
      .map((column) => `${this.valueOf(column)} AS ${this.quoteName(column.name)}`)
      .join(", ");
    const scoped = this.scoped(this.whereConditions);
    const where = scoped.length > 0 ? `WHERE ${scoped.join(" AND ")}` : "";
    const first = this.firstRows;
    const isMetadataPicked = this.readsMetadata([
      ...this.filterColumns,
      ...(first?.order ?? []),
      ...this.asOfColumns,
    ]);
    const isMetadataRead = isMetadataPicked || this.readsMetadata(outputs.map(({ name }) => name));
    if (first === undefined) {
      return this.joinClauses([
        this.withClause(),
        `SELECT ${projection}`,
        `FROM ${this.rowsFrom(isMetadataRead)}`,
        where,
      ]);
    }

    const key = this.key.join(", ");
    const order = first.order
      .map((column) =>
        this.nanApart(
          this.projectedExpression(column),
          this.outputColumn(column).type,
          "ASC NULLS FIRST",
        ),
      )
      .join(", ");
    const firstKeys = this.joinClauses([
      `SELECT ${key}`,
      `FROM ${this.rowsFrom(isMetadataPicked)}`,
      where,
      first.withTies ? `ORDER BY ${order}` : `ORDER BY ${order}, ${key}`,
      first.withTies ? `LIMIT ${first.count} WITH TIES` : `LIMIT ${first.count}`,
    ]);
    const conditions = [...scoped, `(${key}) IN (${firstKeys})`];
    return this.joinClauses([
      this.withClause(),
      `SELECT ${projection}`,
      `FROM ${this.rowsFrom(isMetadataRead)}`,
      `WHERE ${conditions.join(" AND ")}`,
    ]);
  }

  /**
   * These rows as an as-of read's second table: per key and time the one with the lowest id, as
   * the warehouse breaks a tie. A device and an array come as JSON text, since no match nulls them.
   */
  buildAsOfSecondary(match: {
    column: string;
    time: string;
    columns: { name: string; alias: string }[];
    filters?: FilterCondition[];
  }): StoreAsOfSecondary {
    const key = this.matchKey(match.column);
    const at = this.instantOf(this.columnExpression(match.time));
    const predicateColumns = new Set(
      match.filters?.filter(({ operator }) => operator === "not_in").map(({ column }) => column),
    );
    const values = match.columns.map(({ name, alias }, index) => {
      const { type, idOf } = this.outputColumn(name);
      const decimalFilter = predicateColumns.has(alias)
        ? this.decimalFieldPredicate(name)
        : undefined;
      const decimalFilterAlias =
        decimalFilter === undefined ? undefined : `${ASOF_DECIMAL_FILTER}${index}`;
      return { name, decimalFilter, column: { name: alias, type, idOf, decimalFilterAlias } };
    });

    const projection = [
      `${key} AS ${ASOF_KEY}`,
      `${at} AS ${ASOF_TIME}`,
      `1 AS ${ASOF_FOUND}`,
      ...values.flatMap(({ name, column, decimalFilter }) => [
        ...this.secondaryValuesOf(name, column),
        ...(decimalFilter === undefined
          ? []
          : [`${decimalFilter} AS ${column.decimalFilterAlias}`]),
      ]),
    ];
    const where = [...this.whereConditions, `${key} IS NOT NULL`, `${at} IS NOT NULL`];
    const isMetadataRead = this.readsMetadata([
      match.column,
      match.time,
      ...match.columns.map(({ name }) => name),
    ]);
    const sql = this.joinClauses([
      this.withClause(),
      `SELECT ${projection.join(", ")}`,
      `FROM ${this.rowsFrom(isMetadataRead)}`,
      `WHERE ${where.join(" AND ")}`,
      `ORDER BY ${ASOF_KEY}, ${ASOF_TIME}, ${this.columnExpression("id")} ASC`,
      `LIMIT 1 BY ${ASOF_KEY}, ${ASOF_TIME}`,
    ]);

    return {
      sql,
      columns: values.map(({ column }) => column),
      readsTable: this.finalTable !== undefined,
    };
  }

  /**
   * Adds another table's columns, each from its latest row with the same key at or before this
   * row's time, and null where there is none or it is older than the tolerance.
   */
  joinAsOf(
    secondary: StoreAsOfSecondary,
    match: { column: string; time: string; toleranceMinutes: number },
  ): this {
    const key = this.matchKey(match.column);
    const at = this.instantOf(this.columnExpression(match.time));
    const isRecent = `${ASOF_SECONDARY}.${ASOF_FOUND} = 1 AND ${ASOF_SECONDARY}.${ASOF_TIME} >= ${at} - INTERVAL ${match.toleranceMinutes} MINUTE`;
    const on = `${key} = ${ASOF_SECONDARY}.${ASOF_KEY} AND ${at} >= ${ASOF_SECONDARY}.${ASOF_TIME}`;
    this.asOfJoin = `ASOF LEFT JOIN (${secondary.sql}) AS ${ASOF_SECONDARY} ON ${on}`;
    this.asOfColumns = [match.column, match.time];
    this.joinsTable = secondary.readsTable;
    this.columns = [
      ...this.columns,
      ...secondary.columns.map(({ name, type, idOf, decimalFilterAlias }) => {
        const matched = (sql: string) => `if(${isRecent}, ${ASOF_SECONDARY}.${sql}, NULL)`;
        if (decimalFilterAlias) this.matchedDecimalFilters.set(name, matched(decimalFilterAlias));
        if (idOf !== "device") {
          return { name, type, idOf, expression: matched(this.quoteName(name)) };
        }

        const device = {
          clientId: matched(this.quoteName(name)),
          label: matched(this.quoteName(this.matchedLabelName(name))),
        };
        return {
          name,
          type,
          idOf,
          isPairText: true,
          expression: `if(${isRecent}, toJSONString(tuple(${device.clientId}, ${device.label})), NULL)`,
          matchedDevice: { ...device, isMatched: isRecent },
        };
      }),
    ];

    return this;
  }

  private secondaryValuesOf(name: string, column: StoreOutputColumn): string[] {
    const expression = this.projectedExpression(name);
    const quoted = this.quoteName(column.name);
    if (column.idOf === "device") {
      const { label } = this.devicePartsOf(this.baseColumn(name));
      return [
        `${expression} AS ${quoted}`,
        `${label} AS ${this.quoteName(this.matchedLabelName(column.name))}`,
      ];
    }
    // A payload's list or object, read whole or as a field, is its JSON text already.
    const isArray = this.arrayColumns.has(name);
    return [`${isArray ? `toJSONString(${expression})` : expression} AS ${quoted}`];
  }

  private matchedLabelName(name: string): string {
    return `${ASOF_LABEL}${name}`;
  }

  /** A matched device is its key's JSON text, since only text can be null where no row matched. */
  private valueOf({ name, idOf }: StoreOutputColumn): string {
    const expression = this.projectedExpression(name);
    if (idOf !== "device") {
      return expression;
    }

    const [base] = this.structPath(name);
    const column = this.baseColumn(base);
    const key = this.deviceKeyOf(this.devicePartsOf(column));
    const matched = column.matchedDevice;
    return matched === undefined ? key : `if(${matched.isMatched}, toJSONString(${key}), NULL)`;
  }

  /**
   * The warehouse groups a device by its struct: a registered one by the registry's row, which its
   * client id names, and any other by its label alone, however many clients share it.
   */
  private deviceKeyOf({ clientId, label }: DeviceParts): string {
    const registered =
      this.deviceSerials.length > 0
        ? `if(${clientId} IN ${DEVICE_CLIENT_IDS}, ${clientId}, NULL)`
        : "CAST(NULL AS Nullable(String))";
    return `tuple(${registered}, ${label})`;
  }

  /** A device's client id and label: a matched table's from its own names, any other's from its
   *  row's. */
  private devicePartsOf(column: StoreColumn): DeviceParts {
    return (
      column.matchedDevice ?? {
        clientId: column.expression,
        label: this.deviceLabelOf(column.expression),
      }
    );
  }

  private rowIdOf(column: string): "contributor" | "device" | undefined {
    const [name, path] = this.structPath(column);
    const isOwnName = path !== undefined && this.rowNames.has(column);
    return isOwnName ? undefined : this.rowIds.get(name);
  }

  /** Spark reads a date as midnight in its session's zone, UTC. */
  private instantOf(sql: string): string {
    return `toDateTime64(${sql}, 6, 'UTC')`;
  }

  private orderColumnOf(item: AggregateExpression): string {
    if (!item.orderColumn?.trim()) {
      throw new QueryBuilderInputError(ORDER_COLUMN_REQUIRED_MESSAGE);
    }
    return item.orderColumn;
  }

  outputColumns(): StoreOutputColumn[] {
    if (this.selectColumns !== undefined) {
      return this.selectColumns.map((name) => this.outputColumn(name));
    }

    const hidden = new Set([
      ...this.variantColumns.map(({ column }) => column),
      ...this.exceptColumns,
    ]);
    const base = this.columns
      .filter(({ name }) => !hidden.has(name))
      .map(({ name, type, idOf, isPairText }) => ({
        name,
        type,
        idOf,
        isPairText,
        isArray: this.arrayColumns.has(name),
      }));
    const flattened = [...this.flattenedFields().values()];
    const fields = this.variantColumns.flatMap((variant) =>
      VariantSchema.isObject(variant.schema)
        ? flattened
            .filter(({ column }) => column === variant.column)
            .map(({ key, field }) => ({
              name: key,
              type: this.variantCastType(field.type),
              ...this.textSource(variant.column, field.name),
            }))
        : [
            {
              name: variant.column,
              type: this.variantCastType(variant.schema),
              ...this.textSource(variant.column),
            },
          ],
    );
    return [...base, ...fields];
  }

  build(): string {
    if (!this.fromClause) {
      throw new Error("FROM clause is required");
    }

    const selectKeyword = this.isDistinct ? "SELECT DISTINCT" : "SELECT";
    let projection = this.projection();
    const scoped = this.scoped(this.whereConditions);
    const where = scoped.length > 0 ? `WHERE ${scoped.join(" AND ")}` : "";
    const ordering = this.ordering;
    if (ordering?.projectKeysAs) {
      // Keep native numbers and registry sort values separate from the formatted result.
      const values = this.sortValues(ordering.column);
      const target = values.length === 1 ? values[0] : `tuple(${values.join(", ")})`;
      const keys = [target, this.rowIdFor(ordering)].filter(Boolean);
      projection += `, tuple(${keys.join(", ")}) AS ${this.quoteName(ordering.projectKeysAs)}`;
    }
    const order =
      ordering && !ordering.projectKeysAs ? `ORDER BY ${this.sortClause(ordering)}` : "";
    const limitClause = this.limitValue === undefined ? "" : `LIMIT ${this.limitValue}`;
    const offsetClause = this.offsetValue === undefined ? "" : `OFFSET ${this.offsetValue}`;

    const sortColumns = this.ordering === undefined ? [] : [this.ordering.column];
    const isMetadataFilteredOrSorted = this.readsMetadata([
      ...this.filterColumns,
      ...sortColumns,
      ...this.asOfColumns,
    ]);
    const isMetadataShown = this.readsMetadata(this.outputColumns().map(({ name }) => name));
    const isMetadataRead = isMetadataFilteredOrSorted || isMetadataShown;

    // Through FINAL, the store reads every column of every matching row before it applies LIMIT.
    // A sorted page therefore finds its rows' keys first, reading only the key columns, and then
    // reads just those rows. A key names one row, so the outer statement needs no LIMIT.
    if (this.isSortedPage()) {
      const key = this.key.join(", ");
      // Rows with equal sort values come in no fixed order, so a row on a page boundary could land
      // on two pages or on none. The key, unique per row, fixes the order.
      const pageOrder = `${order}, ${key}`;
      // A chart of the table's own columns has no payload to keep from the other rows, and its key
      // filters leave FINAL fewer rows to merge, so finding the keys first only reads the table
      // twice. Otherwise the one statement reads every shown column up to the page's last row,
      // which a descending sort or a filter that keeps few rows takes to the experiment's end.
      const isOneRead =
        this.readsOwnColumns([...this.filterColumns, ...sortColumns]) && this.narrowsByKey();
      if (isOneRead) {
        return this.joinClauses([
          this.withClause(),
          `SELECT ${projection}`,
          `FROM ${this.fromClause}`,
          ...this.filterClauses(),
          pageOrder,
          limitClause,
          offsetClause,
        ]);
      }

      const page = this.joinClauses([
        `SELECT ${key}`,
        `FROM ${this.rowsFrom(isMetadataFilteredOrSorted)}`,
        where,
        pageOrder,
        limitClause,
        offsetClause,
      ]);
      const isOnPage = `(${key}) IN (${page})`;
      return this.joinClauses([
        this.withClause(),
        `SELECT ${projection}`,
        `FROM ${this.rowsFrom(isMetadataRead)}`,
        `WHERE ${[...this.scoped(this.scope), isOnPage].join(" AND ")}`,
        order,
      ]);
    }

    const isTableRead = this.isTableRead() && !isMetadataRead;
    return this.joinClauses([
      this.withClause(),
      `${selectKeyword} ${projection}`,
      `FROM ${this.rowsFrom(isMetadataRead)}`,
      ...(isTableRead ? this.filterClauses() : [where]),
      order,
      limitClause,
      offsetClause,
    ]);
  }

  private isSortedPage(): boolean {
    return this.ordering !== undefined && this.limitValue !== undefined && !this.isDistinct;
  }

  /** Whether the statement reads the chart's table by itself, where the store takes a PREWHERE. */
  private isTableRead(): boolean {
    return this.finalTable !== undefined && this.asOfJoin === undefined;
  }

  /**
   * Whether a chart reads only columns the table stores as they are: no payload or its fields, no
   * sheet's fields and no second table's columns.
   */
  private readsOwnColumns(named: string[]): boolean {
    const names = [...this.outputColumns().map(({ name }) => name), ...named];
    return (
      this.isTableRead() &&
      names.every((name) => {
        const [base] = this.structPath(name);
        const column = this.columns.find((candidate) => candidate.name === base);
        const isField = this.flattenedFields().has(name);
        return column !== undefined && column.type !== "VARIANT" && !isField;
      })
    );
  }

  /**
   * Whether the read's filters are all on the key and narrow what FINAL merges. A filter on the
   * key column the rows run along does not narrow a sort along it: the key's index bounds the
   * keys-first statement to what it keeps as well, and that statement reads only the page's end.
   */
  private narrowsByKey(): boolean {
    const isKeyAlone = this.whereConditions.every(
      (condition) => this.scope.includes(condition) || this.keyConditions.includes(condition),
    );
    const isSortWalked = (expression: string) =>
      this.sortsAlongKey() && expression === this.walkedKey();
    return isKeyAlone && this.keyFiltered.some((expression) => !isSortWalked(expression));
  }

  /** Whether the read sorts by the key column its rows run along. */
  private sortsAlongKey(): boolean {
    const { ordering } = this;
    const isPlainSort =
      ordering !== undefined && ordering.mode === undefined && this.orderIds === undefined;
    return isPlainSort && this.projectedExpression(ordering.column) === this.walkedKey();
  }

  /**
   * The key column a read's rows run along after the experiment: the first one its scope leaves
   * free, so a macro's rows run along their capture time and an upload table's along its upload
   * time.
   */
  private walkedKey(): string | undefined {
    return this.key.find((expression) => expression !== this.heldKey);
  }

  /** The key's filters before FINAL merges a row's copies, and every other condition after. */
  private filterClauses(): string[] {
    const merged = this.whereConditions.filter(
      (condition) => !this.keyConditions.includes(condition),
    );
    return [
      this.keyConditions.length > 0 ? `PREWHERE ${this.keyConditions.join(" AND ")}` : "",
      merged.length > 0 ? `WHERE ${merged.join(" AND ")}` : "",
    ];
  }

  /** Each column under its name; of the columns read from one payload's text, the first carries
   *  the text and the rest carry nothing, so a row holds each text once. */
  private projection(): string {
    const carried = new Set<string>();
    return this.outputColumns()
      .map((column) => {
        const text = column.text?.column;
        if (text === undefined) {
          return `${this.projectedValue(column)} AS ${this.quoteName(column.name)}`;
        }
        const carries = !carried.has(text);
        carried.add(text);
        return `${carries ? text : "NULL"} AS ${this.quoteName(column.name)}`;
      })
      .join(", ");
  }

  private readsMetadata(names: string[]): boolean {
    if (!this.takesCustomMetadata) {
      return false;
    }
    const fields = new Set(
      [...this.flattenedFields().values()]
        .filter(({ column }) => column === CUSTOM_METADATA)
        .map(({ key }) => key),
    );
    return names.some((name) => fields.has(name));
  }

  /**
   * What a statement reads its rows from: the table's own, with the sheets' fields where the
   * statement reads custom metadata, and an as-of read's second table beside them.
   */
  private rowsFrom(isMetadataRead: boolean): string {
    const rows = isMetadataRead ? this.withMetadata() : this.source();
    if (this.asOfJoin === undefined) {
      return rows;
    }
    const primary = isMetadataRead ? rows : this.aliasedSource(ASOF_PRIMARY);
    return `${primary} ${this.asOfJoin}`;
  }

  /**
   * The rows with the fields of the row each sheet matches, one LEFT JOIN per sheet. The sheets join
   * the rows' own source, not a subquery of it, through which the store reads a payload whole to
   * take one path.
   */
  private withMetadata(): string {
    const joins = this.matchedSheets().map(
      ({ id, match, alias }) =>
        `LEFT JOIN (SELECT identifier, fields AS ${alias}_fields FROM experiment_metadata_rows(experiment = ${this.experiment}) WHERE sheet_id = ${this.escapeValue(id)}) AS ${alias} ON ${alias}.identifier = ${match}`,
    );
    return this.joinClauses([this.aliasedSource("base"), ...joins]);
  }

  /** The rows' source under an alias, which comes before FINAL. */
  private aliasedSource(alias: string): string {
    const table = this.finalTable ?? this.tableInPlaceOfView();
    return table === undefined ? `${this.fromClause} AS ${alias}` : `${table} AS ${alias} FINAL`;
  }

  /** The sheets, oldest first, that match a question's answer or the device; a sheet matching any
   *  other column matches no row. */
  private matchedSheets(): {
    id: string;
    match: string;
    alias: string;
    fields: ReadonlySet<string>;
    nestsObjects: boolean;
  }[] {
    return this.sheets.flatMap(({ id, matchOn, fields, nestsObjects }, index) => {
      const match = this.sheetMatch(matchOn);
      return match === null ? [] : [{ id, match, alias: `sheet_${index}`, fields, nestsObjects }];
    });
  }

  private sheetMatch(matchOn: string): string | null {
    if (matchOn === "column:device_id") {
      return "base.device_id";
    }
    return matchOn.startsWith("column:")
      ? null
      : `base.questions_data[${this.escapeValue(matchOn)}]`;
  }

  /**
   * A field's text from the newest sheet with that top-level key, even when its value is null.
   * simpleJSON copies digits as written and can read past 64-bit integers. For sheets with
   * objects or escaped keys, it can pick the wrong field. Decimal exclusions in those sheets
   * quote the numbers before the full JSON parser reads them.
   */
  private metadataText(name: string, exactDecimal = false): string {
    const key = this.escapeValue(name);
    const newestFirst = this.matchedSheets()
      .filter(({ fields }) => fields.has(name))
      .reverse();
    const branches = newestFirst.flatMap(({ alias, fields, nestsObjects }) => {
      const text = `${alias}_fields`;
      if (
        exactDecimal &&
        (nestsObjects || [...fields].some((field) => JSON.stringify(field) !== `"${field}"`))
      ) {
        const json = this.jsonWithQuotedNumbers(text);
        return [`JSONHas(${json}, ${key})`, `JSONExtractString(${json}, ${key})`];
      }
      const json = nestsObjects ? "JSON" : "simpleJSON";
      return [`${json}Has(${text}, ${key})`, `${json}ExtractRaw(${text}, ${key})`];
    });
    return branches.length === 0
      ? "CAST(NULL AS Nullable(String))"
      : `multiIf(${branches.join(", ")}, NULL)`;
  }

  private outputColumn(name: string): StoreOutputColumn {
    const field = this.flattenedFields().get(name);
    if (field !== undefined) {
      return {
        name,
        type: this.variantCastType(field.field.type),
        ...this.textSource(field.column, field.field.name),
      };
    }
    const whole = this.wholeVariant(name);
    if (whole !== undefined) {
      return {
        name,
        type: this.variantCastType(whole.schema),
        ...this.textSource(whole.column),
      };
    }
    const [base, path] = this.structPath(name);
    if (path !== undefined) {
      return { name, type: this.typeOf(name) };
    }
    const { type, idOf, isPairText } = this.baseColumn(base);
    return { name, type, idOf, isPairText, isArray: this.arrayColumns.has(base) };
  }

  /**
   * Integers come back as text, since ids pass 2^53, and decimals as text at their scale, as Spark
   * writes 1.5 at scale 2 as 1.50. A device comes back as its client id and the label its row's own
   * names give, which the backend finishes with the registry's serial number.
   */
  private projectedValue({ name, type, idOf, isPairText }: StoreOutputColumn): string {
    const expression = this.projectedExpression(name);
    const isClientId = idOf === "device" && !isPairText;
    if (isClientId) {
      const { clientId, label } = this.devicePartsOf(this.baseColumn(this.structPath(name)[0]));
      return `tuple(${clientId}, ${label})`;
    }
    if (this.isIntegerType(type)) {
      return `toString(${expression})`;
    }
    const decimal = VariantSchema.decimalOf(type);
    return decimal === null ? expression : `toDecimalString(${expression}, ${decimal.scale})`;
  }

  private projectedExpression(name: string): string {
    const field = this.fieldExpressions().get(name);
    if (field !== undefined) {
      return field;
    }
    const whole = this.wholeVariant(name);
    return whole === undefined ? this.columnExpression(name) : this.wholeColumn(whole);
  }

  private wholeVariant(name: string): FlattenedSource | undefined {
    return this.variantColumns.find(
      ({ column, schema }) => column === name && !VariantSchema.isObject(schema),
    );
  }

  private sortValues(column: string): string[] {
    if (this.orderIds === undefined) return [this.projectedExpression(column)];
    const [name] = this.structPath(column);
    const base = this.baseColumn(name);
    if (base.idOf !== "device") return [this.orderPlace(base.expression)];
    // A whole device sorts by the registry's id, then its label.
    const { clientId, label } = this.devicePartsOf(base);
    return [this.orderPlace(clientId), label];
  }

  private sortClause(ordering: QueryOrdering): string {
    const { column, direction = "ASC" } = ordering;
    const values = this.sortValues(column);
    const rowId = this.rowIdFor(ordering);
    if (this.orderIds !== undefined) {
      const nulls = direction === "ASC" ? "NULLS FIRST" : "NULLS LAST";
      const keys = values.map((value) => `${value} ${direction} ${nulls}`);
      if (rowId) keys.push(`${rowId} ASC`);
      return keys.join(", ");
    }
    return this.valueOrdering(ordering, values[0], this.outputColumn(column).type, rowId);
  }

  /** Sort a projected tuple of the parent's native value and optional row id. */
  reverseProjectedOrdering(ordering: QueryOrdering, name: string, type?: string): string {
    const keys = this.quoteName(name);
    return this.valueOrdering(
      { ...ordering, direction: ordering.direction === "DESC" ? "ASC" : "DESC" },
      `${keys}.1`,
      type,
      ordering.rowId ? `${keys}.2` : undefined,
      true,
    );
  }

  /** Spark sorts nulls first going up and last going down; the store puts them last both ways. */
  private valueOrdering(
    ordering: QueryOrdering,
    target: string,
    type?: string,
    rowIdSql?: string,
    reverse = false,
  ): string {
    const { direction = "ASC", mode } = ordering;
    const nulls = direction === "ASC" ? "NULLS FIRST" : "NULLS LAST";
    const tieBreak = rowIdSql ? `, ${rowIdSql} ${reverse ? "DESC" : "ASC"}` : "";
    if (mode?.kind === "numericString") {
      return numericStringOrdering(this.numericStringKeys(target, rowIdSql), direction, reverse);
    }
    if (mode?.kind === "number") {
      const sorted = this.nanApart(
        target,
        type,
        `${direction} NULLS ${reverse ? "FIRST" : "LAST"}`,
      );
      return `${sorted}${tieBreak}`;
    }
    if (mode?.kind === "pseudonym") {
      return `${this.contributorPseudonym(target, mode.salt)} ${direction} ${nulls}${tieBreak}`;
    }
    const sorted = this.nanApart(target, type, `${direction} ${nulls}`);
    return `${sorted}${tieBreak}`;
  }

  /** The place of the group holding an id in the order, which ids that tie share. */
  private orderPlace(idSql: string): string {
    return `arrayElement(${ORDER_RANKS}, indexOf(${ORDER_IDS}, ${idSql}))`;
  }

  /** The same place by a hash lookup, for a key every row reads: a scan of the list per row costs
   *  as much as the rest of a read. */
  private rowOrderPlace(idSql: string): string {
    return `transform(${idSql}, ${ORDER_IDS}, ${ORDER_RANKS}, 0)`;
  }

  /** The warehouse's keys for text that holds a number, in the store's functions. */
  private numericStringKeys(value: string, rowId?: string): NumericStringKeys {
    const trimmed = `trim(BOTH concat(char(9), char(10), char(11), char(12), char(13), ' ') FROM ${value})`;
    const representable = `match(${trimmed}, '^[+-]?(?:0*[0-9]{1,20}(?:[.][0-9]{0,18}0*)?|[.][0-9]{1,18}0*)$')`;
    const decimal = `CASE WHEN ${representable} THEN toDecimal128OrNull(${trimmed}, 18) END`;
    const group = `CASE WHEN (${decimal}) IS NOT NULL THEN 0 WHEN ${trimmed} IS NULL OR ${trimmed} = '' THEN 2 ELSE 1 END`;
    return { group, decimal, value, rowId };
  }

  /**
   * The label the warehouse shows for a device, from the serial numbers the store is handed. A
   * read handed none labels devices by their rows' names alone.
   */
  private deviceLabelOf(clientIdSql: string): string {
    const hasSerials = this.deviceSerials.length > 0;
    return deviceLabel({
      serialNumber: hasSerials
        ? this.serialNumberOf(clientIdSql)
        : "CAST(NULL AS Nullable(String))",
      deviceName: this.baseColumn("device_name").expression,
      deviceId: this.baseColumn("device_id").expression,
      clientId: clientIdSql,
    });
  }

  /** A hash lookup per row, where a scan of the list per row costs as much as the rest of a read. */
  private serialNumberOf(clientIdSql: string): string {
    return `transform(${clientIdSql}, ${DEVICE_CLIENT_IDS}, ${DEVICE_SERIALS}, CAST(NULL AS Nullable(String)))`;
  }

  /**
   * The id lists a statement reads, each written once under a name: a sorted page reads them in
   * its inner and outer statements, and a label reads its serial twice.
   */
  private withClause(): string {
    const quoted = (values: string[]) => values.map((value) => this.escapeValue(value)).join(", ");
    const idOrder = this.orderIds;
    const lists = [
      ...(idOrder === undefined
        ? []
        : [
            `[${quoted(idOrder.flat())}] AS ${ORDER_IDS}`,
            `CAST([${idOrder.flatMap((ids, place) => ids.map(() => place + 1)).join(", ")}] AS Array(UInt32)) AS ${ORDER_RANKS}`,
          ]),
      ...(this.deviceSerials.length === 0
        ? []
        : [
            `[${quoted(this.deviceSerials.map(([clientId]) => clientId))}] AS ${DEVICE_CLIENT_IDS}`,
            `CAST([${this.deviceSerials.map(([, serial]) => (serial === null ? "NULL" : this.escapeValue(serial))).join(", ")}] AS Array(Nullable(String))) AS ${DEVICE_SERIALS}`,
          ]),
      ...(this.flaggedRowIds === undefined
        ? []
        : [`CAST([${quoted(this.flaggedRowIds)}] AS Array(String)) AS ${FLAGGED_ROW_IDS}`]),
    ];
    return lists.length === 0 ? "" : `WITH ${lists.join(", ")}`;
  }

  private structPath(column: string): [string, string | undefined] {
    const dot = column.indexOf(".");
    return dot === -1 ? [column, undefined] : [column.slice(0, dot), column.slice(dot + 1)];
  }

  private baseColumn(name: string): StoreColumn {
    const column = this.columns.find((candidate) => candidate.name === name);
    if (column === undefined) {
      throw new QueryBuilderInputError(`Unknown column '${name}'`);
    }
    return column;
  }

  /** The warehouse type of a column a filter names. A struct's fields here are all text. */
  private typeOf(column: string): string {
    const field = this.flattenedFields().get(column);
    if (field !== undefined) {
      return this.variantCastType(field.field.type);
    }
    const [name, path] = this.structPath(column);
    return path === undefined ? this.baseColumn(name).type : "STRING";
  }

  private fieldExpressions(): ReadonlyMap<string, string> {
    this.expressions ??= new Map(
      [...this.flattenedFields().values()].map(({ key, column, field }) => [
        key,
        this.fieldExpression(column, field),
      ]),
    );
    return this.expressions;
  }

  /** Each field by the name it reads as, which no two fields share. */
  private flattenedFields(): ReadonlyMap<string, FlattenedField> {
    this.fields ??= new Map(
      FlattenedFields.resolve(this.reservedColumns, this.variantColumns).map((field) => [
        field.key,
        field,
      ]),
    );
    return this.fields;
  }

  private forgetFields(): void {
    this.fields = undefined;
    this.expressions = undefined;
  }

  /**
   * A scalar reads as its type and is null when the value holds another, as `try_variant_get`
   * reads it. Anything else reads as JSON, which the adapter writes out as the warehouse does.
   * Answers are a map of text, so every answer reads by key, a Number question's as Spark casts
   * its text.
   */
  private fieldExpression(column: string, field: VariantField): string {
    const type = this.variantCastType(field.type);
    if (column === "questions_data") {
      const answer = `${column}[${this.escapeValue(field.name)}]`;
      if (type === "DOUBLE") {
        return this.textAsDouble(answer);
      }
      return type === "STRING" ? answer : this.typedScalar(answer, type);
    }
    if (column === CUSTOM_METADATA) {
      return this.metadataValue(this.metadataText(field.name), type);
    }

    // Quoted, the payload column would read as a table name before its subcolumn.
    const path = `${column}.${this.subcolumn(field.name)}`;
    const object = `${column}.^${this.subcolumn(field.name)}`;
    return this.typedValue(path, object, type);
  }

  /** Pages show the payload's original text. Charts, sorts and distinct reads use the stored value. */
  private textSource(column: string, key?: string): Pick<StoreOutputColumn, "text"> {
    const text = this.payloadTexts[column];
    const readsText = text !== undefined && !this.isDistinct && !this.plotsValues;
    return readsText ? { text: { column: text, key } } : {};
  }

  /** The feed stores a payload that is no object as `{"_items": [...]}` or `{"_value": x}`. */
  private wholeColumn({ column: source, schema }: FlattenedSource): string {
    const type = this.variantCastType(schema);
    if (type.startsWith("ARRAY<")) {
      return `toJSONString(${source}._items)`;
    }
    if (type === "VARIANT") {
      return [
        `multiIf(dynamicType(${source}._items) != 'None', toJSONString(${source}._items)`,
        `dynamicType(${source}._value) != 'None', toJSONString(${source}._value)`,
        `toJSONString(${source}))`,
      ].join(", ");
    }
    return this.typedValue(`${source}._value`, `${source}.^_value`, type);
  }

  private decimalFieldPredicate(name: string): string | undefined {
    const resolved = this.flattenedFields().get(name);
    if (!resolved) return undefined;
    const { column, field } = resolved;
    const decimal = SparkDecimal.of(this.variantCastType(field.type));
    if (!decimal) return undefined;

    if (column === CUSTOM_METADATA) {
      return this.decimalValue(this.metadataText(field.name, true), decimal);
    }
    const text = this.payloadTexts[column];
    if (!text) return undefined;
    const json = this.jsonWithQuotedNumbers(text);
    const raw = `JSONExtractString(${json}, ${this.escapeValue(field.name)})`;
    const path = `${column}.${this.subcolumn(field.name)}`;
    return this.payloadDecimal(text, raw, path, decimal);
  }

  /** Quote numbers before ClickHouse parses them. Match whole strings first to preserve keys and
   *  escapes, and let the JSON parser resolve the top-level field. */
  private jsonWithQuotedNumbers(text: string): string {
    const tokens = String.raw`("(?:[^"\\]|\\.)*"|[^"0-9-]+)|(-?[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)`;
    const groups = `extractAllGroupsVertical(ifNull(${text}, ''), ${this.escapeValue(tokens)})`;
    return `arrayStringConcat(arrayMap(token -> if(empty(token[2]), token[1], concat('"', token[2], '"')), ${groups}))`;
  }

  /** Without 0009's payload text, only the stored JSON number is available. */
  private payloadDecimal(
    text: string,
    rawValue: string,
    path: string,
    decimal: SparkDecimal,
  ): string {
    return this.decimalValue(`if(isNull(${text}), toString(${path}), ${rawValue})`, decimal);
  }

  private decimalValue(sql: string, { precision, scale }: SparkDecimal): string {
    const storeType = `Decimal(${precision}, ${scale})`;
    return `accurateCastOrNull(${sql}, ${this.escapeValue(storeType)})`;
  }

  /** An object that holds no paths was null or empty, and reads as null. */
  private typedValue(path: string, object: string, type: string): string {
    const objectJson = `if(length(JSONAllPaths(assumeNotNull(${object}))) = 0, NULL, toJSONString(${object}))`;
    if (type.startsWith("STRUCT<")) {
      return objectJson;
    }
    if (type.startsWith("ARRAY<")) {
      return `toJSONString(${path})`;
    }
    if (type === "VARIANT") {
      return `if(dynamicType(${path}) != 'None', toJSONString(${path}), ${objectJson})`;
    }
    return this.typedScalar(path, type);
  }

  /**
   * Text as Spark casts it to a double, through Java's parser: blanks and control characters
   * trimmed, a trailing d or f read, and null for text that holds no number.
   */
  private textAsDouble(textSql: string): string {
    const trimmed = `replaceRegexpAll(${textSql}, ${this.escapeValue("^[\\x00-\\x20]+|[\\x00-\\x20]+$")}, '')`;
    const number = "^([+-]?(?:[0-9]+[.]?[0-9]*|[.][0-9]+)(?:[eE][+-]?[0-9]+)?)[dDfF]$";
    const unsuffixed = `replaceRegexpOne(${trimmed}, ${this.escapeValue(number)}, ${this.escapeValue("\\1")})`;
    return `toFloat64OrNull(${unsuffixed})`;
  }

  /** A sheet value's JSON text typed as an answer's text is, a decimal at the schema's scale; an
   *  object, an array or a mix of kinds shows as its JSON. A mix keeps an explicit null as `null`,
   *  as `try_variant_get` shows it, where a typed value reads it as none. */
  private metadataValue(text: string, type: string): string {
    const decimal = SparkDecimal.of(type);
    if (decimal) {
      return this.decimalValue(text, decimal);
    }
    if (type === "DOUBLE") {
      return this.textAsDouble(text);
    }
    if (type === "STRING") {
      return `JSONExtract(${text}, 'Nullable(String)')`;
    }
    if (type === "VARIANT") {
      return text;
    }
    const isScalar = type in STORE_SCALARS;
    return isScalar ? this.typedScalar(text, type) : `nullIf(${text}, 'null')`;
  }

  private typedScalar(sql: string, type: string): string {
    const storeType = STORE_SCALARS[type] ?? "String";
    return `accurateCastOrNull(${sql}, ${this.escapeValue(storeType)})`;
  }

  /** The store keeps a dot in a key as %2E, so "Plot no." stays one key. */
  private subcolumn(name: string): string {
    return this.quoteName(name.replaceAll(".", "%2E"));
  }

  /** The store reads backslash escapes inside a quoted name, where Spark reads none. */
  quoteName(name: string): string {
    return `\`${name.replaceAll("\\", "\\\\").replaceAll("`", "\\`")}\``;
  }
}
