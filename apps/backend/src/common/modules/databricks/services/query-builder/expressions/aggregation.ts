import { aggregationOutputName } from "@repo/api/domains/experiment/data/aggregation-output";
import {
  aggregateKind,
  hasRowWindowGroupingConflict,
  ORDER_COLUMN_REQUIRED_MESSAGE,
  ROW_WINDOW_GROUPING_MESSAGE,
} from "@repo/api/domains/experiment/data/experiment-data.schema";

import { SqlQueryBuilder } from "../query-builder.base";
import type { BaseQueryBuilder } from "../query-builder.base";
import type {
  AggregateExpression,
  AggregationSpec,
  GroupByExpression,
  QueryOrdering,
} from "../query-builder.types";
import { QueryBuilderInputError } from "../query-builder.types";

/** What an aggregated read groups, computes, sorts and pages by. */
interface AggregationRead {
  columnNames?: string[];
  columns?: string[];
  /** Flattened payload fields the inner query exposes, each under one name that may hold a dot. */
  fieldNames?: string[];
  aggregation?: AggregationSpec;
  ordering?: QueryOrdering;
  limit?: number;
  offset?: number;
}

/** One output of an aggregated read, or every column of its rows where nothing groups. */
export type AggregationOutput = NamedOutput | { kind: "rows" };

/** A group's or an aggregate's output, which a read may sort by. */
export type NamedOutput =
  | { kind: "group"; name: string; item: GroupByExpression }
  | { kind: "aggregate"; name: string; item: AggregateExpression };

/** True when the spec has any grouping or aggregate functions to apply. */
export function hasAggregationContent(spec: AggregationSpec | undefined): boolean {
  if (!spec) return false;
  return (spec.groupBy?.length ?? 0) > 0 || (spec.functions?.length ?? 0) > 0;
}

/** True when the spec groups nothing and only adds windows, so its rows are the rows it reads. */
export function keepsEveryRow(spec: AggregationSpec): boolean {
  const isWindow = (fn: AggregateExpression["function"]) =>
    fn === "cumsum" || aggregateKind(fn) === "rowWindow";
  return (
    (spec.groupBy ?? []).length === 0 &&
    (spec.functions ?? []).every(({ function: fn }) => isWindow(fn))
  );
}

/**
 * Build a single aggregate call (`SUM(col)`, `COUNT(*)`, `CORR(a, b)`, ...)
 * plus the alias the outer SELECT exposes it under. Cumsum is rejected here:
 * it's a window function, handled by `buildCumsumExpression`.
 */
export function buildAggregateExpression(
  agg: AggregateExpression,
  builder: BaseQueryBuilder,
): { sql: string; alias: string } {
  if (agg.function === "cumsum") {
    throw new QueryBuilderInputError(
      "buildAggregateExpression: cumsum is a window function, route through buildCumsumExpression",
    );
  }
  if (
    agg.function === "previous" ||
    agg.function === "change_from_previous" ||
    agg.function === "row_number"
  ) {
    throw new QueryBuilderInputError("Row windows must use the window-only query path");
  }
  if (agg.function === "latest" || agg.function === "earliest") {
    if (!agg.orderColumn?.trim()) {
      throw new QueryBuilderInputError(ORDER_COLUMN_REQUIRED_MESSAGE);
    }
    const fn = agg.function === "latest" ? "MAX_BY" : "MIN_BY";
    const order = builder.escapeIdentifier(agg.orderColumn);
    const key = agg.tieBreaker
      ? `CASE WHEN ${order} IS NULL THEN NULL ELSE struct(${order}, ${builder.escapeIdentifier(agg.tieBreaker)}) END`
      : order;
    return {
      sql: `${fn}(${builder.escapeIdentifier(agg.column)}, ${key})`,
      alias: builder.aggregateAlias(agg),
    };
  }
  if (agg.function === "count_distinct") {
    return {
      sql: `COUNT(DISTINCT ${builder.escapeIdentifier(agg.column)})`,
      alias: builder.aggregateAlias(agg),
    };
  }
  if (agg.function === "corr") {
    if (!agg.secondColumn || agg.secondColumn.length === 0) {
      throw new QueryBuilderInputError("buildAggregateExpression: 'corr' requires a secondColumn");
    }
    return {
      sql: `CORR(${builder.escapeIdentifier(agg.column)}, ${builder.escapeIdentifier(agg.secondColumn)})`,
      alias: builder.aggregateAlias(agg),
    };
  }
  // Exhaustive Record: adding an AggregateFunction without also handling it
  // in the dedicated branches above is a TS error here. Databricks needs
  // the spelled-out names (STDDEV/VARIANCE, not STD/VAR).
  const ROW_AGGREGATE_SQL: Record<
    Exclude<
      AggregateExpression["function"],
      | "cumsum"
      | "corr"
      | "count_distinct"
      | "previous"
      | "change_from_previous"
      | "row_number"
      | "latest"
      | "earliest"
    >,
    string
  > = {
    sum: "SUM",
    avg: "AVG",
    count: "COUNT",
    min: "MIN",
    max: "MAX",
    std: "STDDEV",
    var: "VARIANCE",
  };

  const sqlFn = ROW_AGGREGATE_SQL[agg.function];
  const colSql = agg.column === "*" ? "*" : builder.escapeIdentifier(agg.column);
  return {
    sql: `${sqlFn}(${colSql})`,
    alias: builder.aggregateAlias(agg),
  };
}

/**
 * The outer sort key, as the pseudonym of a contributor id when the experiment anonymizes. Numeric
 * string ordering ranks stored answers, not aggregated outputs, so it is not applied here.
 */
function sortTarget(
  builder: BaseQueryBuilder,
  ordering: QueryOrdering | undefined,
): string | undefined {
  if (!ordering) {
    return undefined;
  }

  const target = builder.escapeIdentifier(ordering.column);
  return ordering.mode?.kind === "pseudonym"
    ? builder.contributorPseudonym(target, ordering.mode.salt)
    : target;
}

/**
 * Wrap already-built inner SQL with an outer SELECT applying GROUP BY +
 * aggregates and final ordering/pagination. User filters are not applied
 * here; they belong in the inner WHERE so filtering runs pre-aggregation
 * against the full table.
 *
 * Two SELECT shapes:
 *   - GROUP BY path:    `SELECT <groupBy>, <row aggs>, <windows> FROM (...) GROUP BY ...`
 *   - Window-only path: `SELECT <columns>, <windows> FROM (...)`, preserving raw rows.
 *     `<columns>` is the caller's `columns`, or `*` when none are named.
 * Both accept an `explode` (`LATERAL VIEW EXPLODE`) so array elements can
 * be grouped by.
 * The window-only path activates only with no groupBy entries and no
 * row-aggregating functions, so raw series can coexist with running totals
 * and raw-row windows.
 */
export function wrapWithAggregation(innerSql: string, opts: AggregationRead): string {
  return buildAggregation(innerSql, opts).sql;
}

/** The aggregated statement and its outputs in their order, each with the item it came from. */
export function buildAggregation(
  innerSql: string,
  opts: AggregationRead,
  builder: BaseQueryBuilder = new SqlQueryBuilder(opts.columnNames),
): { sql: string; outputs: AggregationOutput[] } {
  const outputNames = new Set<string>();
  const groupOutputs: NamedOutput[] = [];
  const rowOutputs: NamedOutput[] = [];
  const windowOutputs: NamedOutput[] = [];
  const quoteAlias = (name: string) =>
    opts.columnNames === undefined ? builder.escapeIdentifier(name) : builder.quoteName(name);
  const selectClauses: string[] = [];
  const groupByClauses: string[] = [];
  const windowProjections: string[] = [];
  const orderSql = sortTarget(builder, opts.ordering);

  let firstGroupBySql: string | undefined;
  let firstGroupColumn: string | undefined;

  if (opts.aggregation) {
    const functions = opts.aggregation.functions ?? [];
    if (
      hasRowWindowGroupingConflict(
        functions.map((item) => item.function),
        (opts.aggregation.groupBy?.length ?? 0) > 0,
      )
    ) {
      throw new QueryBuilderInputError(ROW_WINDOW_GROUPING_MESSAGE);
    }
    for (const item of opts.aggregation.groupBy ?? []) {
      const expr = item.timeBucket
        ? builder.buildTimeBucketExpression(item.column, item.timeBucket)
        : item.widthBucket
          ? builder.buildWidthBucketExpression(item.column, item.widthBucket, item.alias)
          : { sql: builder.groupKey(item.column), alias: aggregationOutputName(item) };

      selectClauses.push(`${expr.sql} AS ${quoteAlias(expr.alias)}`);
      outputNames.add(expr.alias);
      groupOutputs.push({ kind: "group", name: expr.alias, item });
      groupByClauses.push(expr.sql);

      firstGroupBySql ??= expr.sql;
      firstGroupColumn ??= item.column;
    }

    const cumsumOrderBy = firstGroupBySql ?? orderSql;
    const cumsumOrderColumn = firstGroupColumn ?? opts.ordering?.column;

    for (const item of opts.aggregation.functions ?? []) {
      if (item.function === "cumsum") {
        if (cumsumOrderBy === undefined) {
          throw new QueryBuilderInputError(
            "Cumulative sum needs an X column or orderBy parameter to define the running-total order",
          );
        }

        const expr = builder.buildCumsumExpression(item, {
          orderBy: cumsumOrderBy,
          orderColumn: cumsumOrderColumn,
          grouped: groupByClauses.length > 0,
        });

        outputNames.add(expr.alias);
        windowOutputs.push({ kind: "aggregate", name: expr.alias, item });
        windowProjections.push(`${expr.sql} AS ${quoteAlias(expr.alias)}`);
        continue;
      }

      if (aggregateKind(item.function) === "rowWindow") {
        const expr = builder.buildRowWindowExpression(item);
        outputNames.add(expr.alias);
        windowOutputs.push({ kind: "aggregate", name: expr.alias, item });
        windowProjections.push(`${expr.sql} AS ${builder.quoteName(expr.alias)}`);
        continue;
      }

      const expr = builder.buildAggregateExpression(item);
      outputNames.add(expr.alias);
      rowOutputs.push({ kind: "aggregate", name: expr.alias, item });
      selectClauses.push(`${expr.sql} AS ${builder.quoteName(expr.alias)}`);
    }
  }

  if (selectClauses.length === 0 && windowProjections.length === 0) {
    throw new Error("buildAggregation called without aggregation content");
  }

  // Explode belongs to the outer FROM: the inner query reads whole rows,
  // the aggregates count elements.
  const explode = opts.aggregation?.explode;
  const from =
    explode === undefined
      ? `(${innerSql})`
      : `(${innerSql}) LATERAL VIEW EXPLODE(${builder.escapeIdentifier(explode.column)}) AS ${quoteAlias(explode.alias)}`;

  let sql: string;
  const isWindowOnly = groupByClauses.length === 0 && selectClauses.length === 0;
  if (isWindowOnly) {
    // Raw series plot from these rows, so keep the columns they name. Every column of a wide
    // table would overrun the warehouse's inline result limit long before the row ceiling.
    const fields = new Set(opts.fieldNames ?? []);
    const kept = [...new Set(opts.columns ?? [])]
      .filter((name) => name.length > 0 && name !== "*")
      .map((name) => (fields.has(name) ? builder.quoteName(name) : builder.escapeIdentifier(name)));
    if (kept.length > 0 && explode !== undefined) kept.push(quoteAlias(explode.alias));
    const raw = kept.length > 0 ? kept.join(", ") : "*";
    sql = `SELECT ${raw}, ${windowProjections.join(", ")} FROM ${from}`;
  } else {
    const projections = [...selectClauses, ...windowProjections];
    sql = `SELECT ${projections.join(", ")} FROM ${from}`;

    if (groupByClauses.length > 0) {
      sql += ` GROUP BY ${groupByClauses.join(", ")}`;
    }
  }

  let clauses = "";
  if (opts.ordering !== undefined && orderSql !== undefined) {
    const outputOrder =
      opts.columnNames !== undefined && outputNames.has(opts.ordering.column)
        ? builder.quoteName(opts.ordering.column)
        : orderSql;
    const sorted = [...groupOutputs, ...rowOutputs, ...windowOutputs].find(
      (output) => output.name === opts.ordering?.column,
    );
    clauses += ` ORDER BY ${builder.aggregateOrdering(outputOrder, opts.ordering, sorted)}`;
  }

  if (opts.limit !== undefined) {
    clauses += ` LIMIT ${opts.limit}`;
    if (opts.offset !== undefined) {
      clauses += ` OFFSET ${opts.offset}`;
    }
  }
  sql = builder.sortedAggregate(sql, clauses);

  const outputs: AggregationOutput[] = isWindowOnly
    ? [{ kind: "rows" }, ...windowOutputs]
    : [...groupOutputs, ...rowOutputs, ...windowOutputs];
  return { sql, outputs };
}
