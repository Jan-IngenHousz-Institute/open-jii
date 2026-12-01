import {
  aggregateKind,
  requiresGroupBy,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import { isNumericType } from "@repo/api/transforms/column-type-utils";
import {
  filterDecimalType,
  isSinglePrecisionFilterType,
} from "@repo/api/transforms/numeric-filter-token";

import { buildAggregateExpression } from "./expressions/aggregation";
import type { NamedOutput } from "./expressions/aggregation";
import { buildCumsumExpression } from "./expressions/cumsum";
import {
  booleanExclusionLiterals,
  buildFilterCondition,
  excludeList,
  exclusionKind,
  fixedPointLiteral,
  numericExclusionValues,
} from "./expressions/filter";
import {
  numericStringKeys,
  numericStringOrder,
  numericStringOrdering,
} from "./expressions/numeric-string-order";
import type { NumericStringKeys } from "./expressions/numeric-string-order";
import { buildTimeBucketExpression } from "./expressions/time-bucket";
import { buildWidthBucketExpression } from "./expressions/width-bucket";
import { buildRowWindowExpression } from "./expressions/window";
import type {
  AggregateExpression,
  AsOfJoin,
  FilterCondition,
  FilterValue,
  QueryOrdering,
  QueryParams,
  TimeBucketUnit,
  WidthBucket,
} from "./query-builder.types";
import { FlattenedFields } from "./schema/flattened-fields";
import type { FlattenedField, FlattenedSource } from "./schema/flattened-fields";
import { VariantSchema } from "./schema/variant-schema";
import type { VariantField } from "./schema/variant-schema";

const SORT_KEYS = ["group", "decimal", "value", "rowId"] as const;

export abstract class BaseQueryBuilder {
  protected isDistinct = false;

  constructor(private readonly columnNames: readonly string[] = []) {}

  abstract select(columns?: string[]): this;
  abstract from(table: string): this;
  abstract where(condition: string): this;
  abstract limit(value: number): this;
  abstract offset(value: number): this;
  abstract build(): string;

  /** Emit `SELECT DISTINCT` instead of `SELECT`. */
  distinct(): this {
    this.isDistinct = true;
    return this;
  }

  protected joinClauses(clauses: string[]): string {
    return clauses.filter((clause) => clause.length > 0).join("\n");
  }

  /**
   * Escape a SQL identifier (table, column, struct field path).
   *
   * Dotted paths (e.g. `contributor.name` to address a well-known sortable
   * struct's display field) are split on `.` and each segment is escaped
   * independently, yielding `` `contributor`.`name` ``. Bare identifiers
   * pass through with one set of backticks.
   */
  escapeIdentifier(identifier: string): string {
    if (this.columnNames.includes(identifier)) {
      return this.quoteName(identifier);
    }
    const parent = this.columnNames
      .filter((name) => identifier.startsWith(`${name}.`))
      .sort((a, b) => b.length - a.length)
      .at(0);
    if (parent !== undefined) {
      return `${this.quoteName(parent)}.${identifier
        .slice(parent.length + 1)
        .split(".")
        .map((part) => this.quoteName(part))
        .join(".")}`;
    }
    return identifier
      .split(".")
      .map((part) => this.quoteName(part))
      .join(".");
  }

  /** One identifier, never a struct path. Column names and aliases may contain dots. */
  quoteName(name: string): string {
    return `\`${name.replaceAll("`", "``")}\``;
  }

  /**
   * SQL string literal. Databricks reads backslash escapes inside literals and joins adjacent
   * literals, so a doubled quote would split the value; backslashes are escaped before quotes.
   */
  escapeValue(value: string): string {
    return `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
  }

  /**
   * Render a scalar filter value to its SQL literal form. Caller is
   * responsible for routing arrays through the IN-operator builder; passing
   * an array here is a programming error.
   */
  escapeScalarValue(value: Exclude<FilterValue, (string | number)[]>): string {
    if (typeof value === "string") {
      return this.escapeValue(value);
    }
    if (typeof value === "number") {
      if (!Number.isFinite(value)) {
        throw new Error("Non-finite numeric values cannot be rendered to SQL");
      }
      return String(value);
    }
    if (typeof value === "boolean") {
      return value ? "true" : "false";
    }
    throw new Error(`Unsupported scalar filter value type: ${typeof value}`);
  }

  /**
   * SQL for a column a filter or ordering names. A plain column is its escaped identifier; the
   * variant builder resolves a flattened field to the expression that extracts it.
   */
  columnExpression(column: string): string {
    return this.escapeIdentifier(column);
  }

  filterColumnExpression(filter: FilterCondition): string {
    return this.columnExpression(filter.column);
  }

  protected buildOrdering(ordering: QueryOrdering, target: string): string {
    const { direction = "ASC", mode } = ordering;
    const rowId = this.rowIdFor(ordering);
    if (mode?.kind === "numericString") {
      return numericStringOrder(target, direction, rowId);
    }

    const tieBreak = rowId ? `, ${rowId} ASC` : "";
    if (mode?.kind === "number") {
      return `${target} ${direction} NULLS LAST${tieBreak}`;
    }
    const value =
      mode?.kind === "pseudonym" ? this.contributorPseudonym(target, mode.salt) : target;
    return `${value} ${direction}${tieBreak}`;
  }

  protected rowIdFor({ rowId }: QueryOrdering): string | undefined {
    return !this.isDistinct && rowId ? this.columnExpression(rowId) : undefined;
  }

  /** The SQL literal a filter on `column` compares with; `value` is one item of the filter's whole
   *  value `compared`, such as an in list. */
  filterLiteral(
    _column: string,
    value: Exclude<FilterValue, (string | number)[]>,
    _compared?: FilterValue,
  ): string {
    return this.escapeScalarValue(value);
  }

  inclusionCondition(
    columnSql: string,
    column: string,
    values: (string | number)[],
    columnType?: string,
  ): string {
    const type = columnType?.toUpperCase().replaceAll(" ", "") ?? "";
    const decimal = filterDecimalType(type);
    if (decimal && values.every((value) => typeof value === "number")) {
      const exact = numericExclusionValues(type, values);
      if (exact.length === values.length) {
        const literals = exact.map(({ mantissa, scale }) =>
          this.decimalFilterLiteral(decimal, mantissa, scale),
        );
        return `${columnSql} IN (${literals.join(", ")})`;
      }
    }

    const literals = values.map((value) => this.filterLiteral(column, value, values));
    return `${columnSql} IN (${literals.join(", ")})`;
  }

  protected decimalFilterLiteral(
    decimal: { precision: number; scale: number },
    mantissa: string,
    scale: number,
  ): string {
    const text = this.escapeValue(fixedPointLiteral(mantissa, scale));
    return `CAST(${text} AS DECIMAL(${decimal.precision},${decimal.scale}))`;
  }

  exclusionCondition(
    columnSql: string,
    column: string,
    values: (string | number)[],
    columnType?: string,
  ): string {
    const type = columnType?.toUpperCase().replaceAll(" ", "") ?? "";
    const kind = exclusionKind(type, column);
    if (kind === "boolean") return excludeList(columnSql, booleanExclusionLiterals(values));
    if (kind === "text") {
      return excludeList(
        `CAST(${columnSql} AS STRING)`,
        values.map((value) => this.escapeValue(String(value))),
      );
    }

    const decimal = filterDecimalType(type);
    const literals = numericExclusionValues(type, values).map(({ value, mantissa, scale }) => {
      if (decimal) return this.decimalFilterLiteral(decimal, mantissa, scale);
      if (isSinglePrecisionFilterType(type)) {
        return `CAST(${this.escapeValue(String(value))} AS FLOAT)`;
      }
      return this.escapeScalarValue(value);
    });
    return excludeList(columnSql, literals);
  }

  /** The column side of a filter comparing `column` with `value`. Spark coerces it itself. */
  comparedColumn(columnSql: string, _column: string, _value: FilterValue): string {
    return columnSql;
  }

  /** A column's value as text, for `LIKE`. Databricks casts to text itself. */
  textOf(columnSql: string, _column: string): string {
    return columnSql;
  }

  /**
   * The pseudonym of a contributor id expression, kept byte-identical to
   * `ContributorAnonymizerService.pseudonymFor`: `Contributor-` + first 6
   * upper-hex of `sha2('<experimentId>:<id>', 256)`.
   */
  contributorPseudonym(idSql: string, salt: string): string {
    const prefix = this.escapeValue(`${salt}:`);
    return `concat('Contributor-', upper(substr(sha2(concat(${prefix}, ${idSql}), 256), 1, 6)))`;
  }

  buildFilterCondition(filter: FilterCondition): string {
    return buildFilterCondition(filter, this);
  }

  /**
   * Apply a single user filter to the WHERE clause. Returning `this` keeps the fluent chain so
   * callers can do `builder.filter(a).filter(b)` or loop over a list.
   */
  filter(condition: FilterCondition): this {
    this.where(this.buildFilterCondition(condition));
    return this;
  }

  buildTimeBucketExpression(column: string, unit: TimeBucketUnit): { sql: string; alias: string } {
    return buildTimeBucketExpression(column, unit, this);
  }

  buildWidthBucketExpression(
    column: string,
    bucket: WidthBucket,
    alias?: string,
  ): { sql: string; alias: string } {
    return buildWidthBucketExpression(column, bucket, this, alias);
  }

  buildAggregateExpression(agg: AggregateExpression): { sql: string; alias: string } {
    return buildAggregateExpression(agg, this);
  }

  /** The SQL a read groups a plain column by. */
  groupKey(column: string): string {
    return this.escapeIdentifier(column);
  }

  /** An aggregated statement sorted and paged by `clauses`, its ORDER BY and LIMIT. */
  sortedAggregate(statement: string, clauses: string): string {
    return `${statement}${clauses}`;
  }

  /** `orderColumn` is the column `orderBy` reads, for a dialect that orders some columns apart. */
  buildCumsumExpression(
    agg: AggregateExpression,
    opts: { orderBy: string; orderColumn?: string; grouped: boolean },
  ): { sql: string; alias: string } {
    return buildCumsumExpression(agg, opts, this);
  }

  buildRowWindowExpression(item: AggregateExpression): { sql: string; alias: string } {
    return buildRowWindowExpression(item, this);
  }

  /**
   * The second table's columns an as-of read names, by a column, a filter, its sort or its
   * aggregation; a read that names no column and groups nothing shows them all.
   */
  secondaryColumnsRead(
    read: Pick<QueryParams, "columns" | "filters" | "ordering" | "aggregation">,
    join: Pick<AsOfJoin, "primaryColumns" | "secondaryColumns">,
  ): AsOfJoin["secondaryColumns"] {
    const { columns, filters, ordering, aggregation } = read;
    const rowAggregation =
      (aggregation?.groupBy?.length ?? 0) > 0 ||
      aggregation?.functions?.some((fn) => requiresGroupBy(fn.function));
    const allNames = new Set([
      ...join.primaryColumns,
      ...join.secondaryColumns.map((column) => column.alias),
    ]);
    const references = [
      ...(columns ?? []),
      ...(filters?.map((filter) => filter.column) ?? []),
      ...(ordering ? [ordering.column] : []),
      ...(aggregation?.groupBy?.map((group) => group.column) ?? []),
      ...(aggregation?.functions?.flatMap((fn) => [
        fn.column,
        ...(fn.secondColumn ? [fn.secondColumn] : []),
        ...(fn.partitionColumn ? [fn.partitionColumn] : []),
        ...(fn.orderColumn ? [fn.orderColumn] : []),
      ]) ?? []),
      ...(aggregation?.explode ? [aggregation.explode.column] : []),
    ];
    return !columns?.length && !rowAggregation
      ? join.secondaryColumns
      : join.secondaryColumns.filter((column) =>
          references.some(
            (reference) =>
              reference === column.alias ||
              (!allNames.has(reference) && reference.startsWith(`${column.alias}.`)),
          ),
        );
  }

  /**
   * The sort of an aggregated read by `target`, the SQL its ordering's column reads as, which is
   * `_output` when the read sorts by one of its outputs.
   */
  aggregateOrdering(
    target: string,
    { direction = "ASC" }: QueryOrdering,
    _output?: NamedOutput,
  ): string {
    return `${target} ${direction}`;
  }

  /** The name an aggregate's output takes when the read gives it none. */
  aggregateAlias(agg: AggregateExpression): string {
    if (agg.alias !== undefined) {
      return agg.alias;
    }
    if (agg.function === "corr") {
      return `${agg.column}_${agg.function}_${agg.secondColumn ?? ""}`;
    }
    const isRowCount = agg.column === "*" && aggregateKind(agg.function) !== "rowWindow";
    return `${isRowCount ? "count" : agg.column}_${agg.function}`;
  }

  /** AND-joined `column = value` equality conditions from [column, value] tuples. */
  buildWhereClause(conditions: [string, string][]): string {
    return conditions
      .map(([column, value]) => `${this.escapeIdentifier(column)} = ${this.escapeValue(value)}`)
      .join(" AND ");
  }

  /**
   * Turn a field type from schema_of_variant_agg() into a type a VARIANT can be cast to.
   *
   * - OBJECT< to STRUCT<: schema_of_variant_agg uses Spark's VARIANT DDL (OBJECT); casts want STRUCT.
   * - VOID to STRING: schema_of_variant_agg emits VOID for a field that is null in every aggregated
   *   row and for the elements of an array that is empty in every row, and VOID is no cast target.
   *   Those values read back as null or as an empty array.
   *
   * Example:
   *   Input:  "ARRAY<OBJECT<text: STRING, dead: VOID, none: ARRAY<VOID>>>"
   *   Output: "ARRAY<STRUCT<text: STRING, dead: STRING, none: ARRAY<STRING>>>"
   */
  variantCastType(fieldType: string): string {
    // VOID as a whole type token; a field named VOID is followed by `:` and stays.
    return fieldType
      .replaceAll("OBJECT<", "STRUCT<")
      .replace(/(^|[<,:]\s*)VOID(?=\s*(?:[>,]|$))/g, "$1STRING");
  }
}

export class SqlQueryBuilder extends BaseQueryBuilder {
  private selectClause = "*";
  private fromClause = "";
  private whereConditions: string[] = [];
  private groupByColumns: string[] = [];
  private orderByClause?: string;
  private limitValue?: number;
  private offsetValue?: number;
  private exceptColumns: string[] = [];

  select(columns?: string[]): this {
    if (columns && columns.length > 0) {
      this.selectClause = columns.map((c) => this.escapeIdentifier(c)).join(", ");
    }
    return this;
  }

  /** Raw SELECT expression, not identifier-escaped. For aggregates/expressions. */
  selectRaw(expression: string): this {
    this.selectClause = expression;
    return this;
  }

  from(table: string): this {
    this.fromClause = table;
    return this;
  }

  where(condition: string): this {
    this.whereConditions.push(condition);
    return this;
  }

  whereEquals(column: string, value: string): this {
    const condition = `${this.escapeIdentifier(column)} = ${this.escapeValue(value)}`;
    this.whereConditions.push(condition);
    return this;
  }

  groupBy(columns: string | string[]): this {
    const cols = Array.isArray(columns) ? columns : [columns];
    this.groupByColumns = cols.map((c) => this.escapeIdentifier(c));
    return this;
  }

  orderBy(ordering: QueryOrdering): this {
    this.orderByClause = this.buildOrdering(ordering, this.columnExpression(ordering.column));
    return this;
  }

  /** Trusted server-side ordering expression, like selectRaw. */
  orderByRaw(expression: string): this {
    this.orderByClause = expression;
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

  /**
   * Exclude columns from the final SELECT
   */
  except(columns: string[]): this {
    this.exceptColumns.push(...columns);
    return this;
  }

  build(): string {
    if (!this.fromClause) {
      throw new Error("FROM clause is required");
    }

    let selectPart = this.selectClause;
    // Databricks/Spark only accepts EXCEPT after a star projection (`*` or
    // `tbl.*`). Combining it with an explicit column list throws
    // PARSE_SYNTAX_ERROR, and it would be redundant anyway since
    // un-listed columns are already excluded by virtue of not being
    // projected. Drop EXCEPT silently in that case.
    if (this.exceptColumns.length > 0 && this.selectClause === "*") {
      const exceptList = this.exceptColumns.map((c) => this.escapeIdentifier(c)).join(", ");
      selectPart = `* EXCEPT (${exceptList})`;
    }

    const selectKeyword = this.isDistinct ? "SELECT DISTINCT" : "SELECT";
    let query = `${selectKeyword} ${selectPart} FROM ${this.fromClause}`;

    if (this.whereConditions.length > 0) {
      query += ` WHERE ${this.whereConditions.join(" AND ")}`;
    }

    if (this.groupByColumns.length > 0) {
      query += ` GROUP BY ${this.groupByColumns.join(", ")}`;
    }

    if (this.orderByClause) {
      query += ` ORDER BY ${this.orderByClause}`;
    }

    if (this.limitValue !== undefined) {
      query += ` LIMIT ${this.limitValue}`;
      if (this.offsetValue !== undefined) {
        query += ` OFFSET ${this.offsetValue}`;
      }
    }

    return query;
  }
}

/**
 * Reads VARIANT columns by typed path in a single SELECT. Each top-level field of a column's
 * schema is its own `try_variant_get` expression, so a query evaluates only the fields it uses,
 * and a value of another type reads as null instead of failing the query.
 */
export class VariantQueryBuilder extends BaseQueryBuilder {
  private selectColumns?: string[];
  private fromClause = "";
  private variantColumns: FlattenedSource[] = [];
  private reservedColumns: string[] = [];
  private whereConditions: string[] = [];
  private ordering?: QueryOrdering;
  private limitValue?: number;
  private offsetValue?: number;
  private exceptColumns: string[] = [];

  select(columns?: string[]): this {
    if (columns && columns.length > 0) {
      this.selectColumns = columns;
    }
    return this;
  }

  from(table: string): this {
    this.fromClause = table;
    return this;
  }

  parseVariant(column: string, schema: string, suffix = column): this {
    this.variantColumns.push({ column, schema, suffix });
    return this;
  }

  /** Names the base columns already hold, so a flattened field that clashes reads as another. */
  reserve(columns: string[]): this {
    this.reservedColumns.push(...columns);
    return this;
  }

  columnExpression(column: string): string {
    return this.fieldExpressions().get(column) ?? super.columnExpression(column);
  }

  override inclusionCondition(
    columnSql: string,
    column: string,
    values: (string | number)[],
    columnType?: string,
  ): string {
    const field = this.flattenedFields().find(({ key }) => key === column);
    return super.inclusionCondition(columnSql, column, values, field?.field.type ?? columnType);
  }

  exclusionCondition(
    columnSql: string,
    column: string,
    values: (string | number)[],
    columnType?: string,
  ): string {
    const field = this.flattenedFields().find(({ key }) => key === column);
    const whole = field
      ? undefined
      : this.variantColumns.find(
          (variant) => variant.column === column && !VariantSchema.isObject(variant.schema),
        );
    if (whole) {
      return super.exclusionCondition(
        this.wholeValue(whole),
        column,
        values,
        this.variantCastType(whole.schema),
      );
    }
    return super.exclusionCondition(
      columnSql,
      column,
      values,
      field ? this.variantCastType(field.field.type) : columnType,
    );
  }

  /** Text compared with a numeric field casts to a number, so text that is not one matches no row
   *  instead of failing the statement. */
  filterLiteral(column: string, value: Exclude<FilterValue, (string | number)[]>): string {
    const literal = super.filterLiteral(column, value);
    const type = this.flattenedFields().find(({ key }) => key === column)?.field.type;
    const isTextAgainstNumber = typeof value === "string" && isNumericType(type?.toUpperCase());
    return isTextAgainstNumber ? `try_cast(${literal} AS DOUBLE)` : literal;
  }

  where(condition: string): this {
    this.whereConditions.push(condition);
    return this;
  }

  orderBy(ordering: QueryOrdering): this {
    this.ordering = ordering;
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

  /**
   * Exclude additional columns from the final SELECT
   */
  except(columns: string[]): this {
    this.exceptColumns.push(...columns);
    return this;
  }

  build(): string {
    if (!this.fromClause) {
      throw new Error("FROM clause is required");
    }
    if (this.variantColumns.length === 0) {
      throw new Error("At least one VARIANT column is required");
    }

    const selectKeyword = this.isDistinct ? "SELECT DISTINCT" : "SELECT";
    const projection = this.selectColumns
      ? this.selectColumns.map((column) => this.projectColumn(column)).join(", ")
      : this.starProjection();
    const where =
      this.whereConditions.length > 0 ? `WHERE ${this.whereConditions.join(" AND ")}` : "";
    const limitClause = this.limitValue ? `LIMIT ${this.limitValue}` : "";
    const offsetClause = this.offsetValue ? `OFFSET ${this.offsetValue}` : "";
    const ordering = this.ordering;

    const query =
      ordering?.mode?.kind === "numericString" &&
      !(
        this.isDistinct &&
        (this.selectColumns === undefined || this.selectColumns.includes(ordering.column))
      )
        ? this.buildNumericQuery(ordering, projection, where)
        : this.joinClauses([
            `${selectKeyword} ${projection}`,
            `FROM ${this.fromClause}`,
            where,
            ordering
              ? `ORDER BY ${this.buildOrdering(ordering, this.orderTarget(ordering.column))}`
              : "",
          ]);

    return this.joinClauses([query, limitClause, offsetClause]);
  }

  private buildNumericQuery(ordering: QueryOrdering, projection: string, where: string): string {
    const { direction = "ASC" } = ordering;
    const rowId = this.rowIdFor(ordering);
    const keys = numericStringKeys(this.columnExpression(ordering.column), rowId);
    const names = this.sortKeyNames();
    const sortedBy: NumericStringKeys = {
      group: names.group,
      decimal: names.decimal,
      value: names.value,
      rowId: rowId === undefined ? undefined : names.rowId,
    };
    const hidden = SORT_KEYS.flatMap((key) => {
      const name = sortedBy[key];
      return name === undefined ? [] : [{ sql: `${keys[key]} AS ${name}`, name }];
    });
    const selectKeyword = this.isDistinct ? "SELECT DISTINCT" : "SELECT";

    // Materialize the keys below the sort, then remove them from the response.
    return this.joinClauses([
      `SELECT * EXCEPT (${hidden.map(({ name }) => name).join(", ")})`,
      "FROM (",
      `${selectKeyword} ${[projection, ...hidden.map(({ sql }) => sql)].join(", ")}`,
      `FROM ${this.fromClause}`,
      where,
      ")",
      `ORDER BY ${numericStringOrdering(sortedBy, direction)}`,
    ]);
  }

  /** Every base column but the raw VARIANTs, then every flattened field under the name it reads
   *  as. */
  private starProjection(): string {
    const excluded = [...this.variantColumns.map(({ column }) => column), ...this.exceptColumns];
    const flattened = this.flattenedFields();
    const fields = this.variantColumns.flatMap((variant) =>
      VariantSchema.isObject(variant.schema)
        ? flattened
            .filter(({ column }) => column === variant.column)
            .map(
              ({ key, field }) =>
                `${this.fieldExpression(variant.column, field)} AS ${this.quoteName(key)}`,
            )
        : [this.wholeColumn(variant)],
    );
    const exceptList = excluded.map((column) => this.escapeIdentifier(column)).join(", ");
    return [`* EXCEPT (${exceptList})`, ...fields].join(", ");
  }

  /** A VARIANT whose schema is no object (an array, a scalar, all nulls) has no fields to
   *  flatten, so it is read whole under its own name. */
  private wholeColumn(variant: FlattenedSource): string {
    return `${this.wholeValue(variant)} AS ${this.quoteName(variant.column)}`;
  }

  private wholeValue({ column, schema }: FlattenedSource): string {
    const castType = this.escapeValue(this.variantCastType(schema));
    return `try_variant_get(${this.escapeIdentifier(column)}, '$', ${castType})`;
  }

  private projectColumn(column: string): string {
    const expression = this.fieldExpressions().get(column);
    return expression === undefined
      ? this.escapeIdentifier(column)
      : `${expression} AS ${this.quoteName(column)}`;
  }

  /** A projected field sorts by its output name, which DISTINCT requires; any other column by
   *  its expression. */
  private orderTarget(column: string): string {
    const isField = this.fieldExpressions().has(column);
    const isProjected = this.selectColumns === undefined || this.selectColumns.includes(column);
    return isField && isProjected ? this.quoteName(column) : this.columnExpression(column);
  }

  /** Quoted names for the numeric sort keys, unlike any name the table or the read can hold.
   *  Spark resolves names case-insensitively. */
  private sortKeyNames(): Record<(typeof SORT_KEYS)[number], string> {
    const taken = new Set(
      [
        ...this.reservedColumns,
        ...this.exceptColumns,
        ...(this.selectColumns ?? []),
        ...this.variantColumns.map(({ column }) => column),
        ...this.flattenedFields().map(({ key }) => key),
        ...(this.ordering ? [this.ordering.column] : []),
      ].map((name) => name.toLowerCase()),
    );
    for (let suffix = 0; ; suffix++) {
      const names = SORT_KEYS.map((key) => {
        const name = `__numeric_order_${key === "rowId" ? "row" : key}`;
        return suffix === 0 ? name : `${name}_${suffix}`;
      });
      if (names.every((name) => !taken.has(name.toLowerCase()))) {
        const [group, decimal, value, rowId] = names.map((name) => this.quoteName(name));
        return { group, decimal, value, rowId };
      }
    }
  }

  /** Output name to extraction SQL. */
  private fieldExpressions(): Map<string, string> {
    return new Map(
      this.flattenedFields().map(({ key, column, field }) => [
        key,
        this.fieldExpression(column, field),
      ]),
    );
  }

  private flattenedFields(): FlattenedField[] {
    return FlattenedFields.resolve(this.reservedColumns, this.variantColumns);
  }

  /**
   * The JSON path syntax has no escape character, so a name holding `"` takes the single-quoted
   * form, and a name holding both quote kinds is looked up as a map key instead.
   */
  private fieldExpression(column: string, field: VariantField): string {
    const source = this.escapeIdentifier(column);
    const castType = this.variantCastType(field.type);

    if (!field.name.includes('"')) {
      const path = this.escapeValue(`$["${field.name}"]`);
      return `try_variant_get(${source}, ${path}, ${this.escapeValue(castType)})`;
    }
    if (!field.name.includes("'")) {
      const path = this.escapeValue(`$['${field.name}']`);
      return `try_variant_get(${source}, ${path}, ${this.escapeValue(castType)})`;
    }

    const value = `element_at(try_cast(${source} AS MAP<STRING, VARIANT>), ${this.escapeValue(field.name)})`;
    return `try_cast(${value} AS ${castType})`;
  }
}
