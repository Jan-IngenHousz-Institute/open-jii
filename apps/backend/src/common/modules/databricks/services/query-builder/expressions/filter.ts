import { isNumericType } from "@repo/api/transforms/column-type-utils";
import { parseNumericExclusionToken } from "@repo/api/transforms/numeric-filter-token";

import type { BaseQueryBuilder } from "../query-builder.base";
import { QueryBuilderInputError } from "../query-builder.types";
import type { FilterCondition } from "../query-builder.types";

export function exclusionKind(type: string, column: string): "numeric" | "boolean" | "text" {
  if (isNumericType(type)) return "numeric";
  if (type === "STRING") return "text";
  if (type === "BOOLEAN") return "boolean";
  throw new QueryBuilderInputError(
    `'not_in' is unavailable for column '${column}' of type ${type || "unknown"}`,
  );
}

export function booleanExclusionLiterals(values: (string | number)[]): string[] {
  return values.flatMap((value) => {
    const token = String(value).trim().toLowerCase();
    if (token === "true" || token === "1") return ["true"];
    if (token === "false" || token === "0") return ["false"];
    return [];
  });
}

export function numericExclusionValues(type: string, values: (string | number)[]) {
  return values
    .map((value) => parseNumericExclusionToken(value, type))
    .filter((token) => token.kind === "number");
}

export function excludeList(columnSql: string, literals: string[]): string {
  return literals.length === 0
    ? "TRUE"
    : `(${columnSql} NOT IN (${literals.join(", ")}) OR ${columnSql} IS NULL)`;
}

export function fixedPointLiteral(mantissa: string, scale: number): string {
  if (scale === 0) return mantissa;
  const sign = mantissa.startsWith("-") ? "-" : "";
  const digits = mantissa.slice(sign.length).padStart(scale + 1, "0");
  return `${sign}${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}

/**
 * Compile a user filter into a SQL boolean expression. Schema-level validation
 * (`zDataFilter`) has already enforced operator/value compatibility, so the
 * defensive checks here only cover what would still generate invalid SQL.
 */
export function buildFilterCondition(filter: FilterCondition, builder: BaseQueryBuilder): string {
  const columnSql = contributorPseudonymColumn(filter, builder);
  const { operator, value } = filter;
  const col = builder.comparedColumn(columnSql, filter.column, value);

  switch (operator) {
    case "equals":
    case "not_equals": {
      if (Array.isArray(value)) {
        throw new Error(`Operator '${operator}' does not accept array values`);
      }

      const op = operator === "equals" ? "=" : "<>";
      return `${col} ${op} ${builder.filterLiteral(filter.column, value)}`;
    }
    case "greater_than":
    case "less_than":
    case "greater_than_or_equal":
    case "less_than_or_equal": {
      if (Array.isArray(value)) {
        throw new Error(`Operator '${operator}' does not accept array values`);
      }

      const op = (
        {
          greater_than: ">",
          less_than: "<",
          greater_than_or_equal: ">=",
          less_than_or_equal: "<=",
        } as const
      )[operator];

      return `${col} ${op} ${builder.filterLiteral(filter.column, value)}`;
    }
    case "contains": {
      if (typeof value !== "string") {
        throw new Error("'contains' operator requires a string value");
      }

      // % and _ in user input are intentionally treated as wildcards.
      return `${builder.textOf(columnSql, filter.column)} LIKE ${builder.escapeValue(`%${value}%`)}`;
    }
    case "in":
    case "not_in": {
      if (!Array.isArray(value) || value.length === 0) {
        throw new Error(`'${operator}' operator requires a non-empty array of values`);
      }

      if (operator === "in") {
        const list = value.map((v) => builder.filterLiteral(filter.column, v, value)).join(", ");
        return `${col} IN (${list})`;
      }
      return builder.exclusionCondition(
        columnSql,
        filter.column,
        value,
        filter.contributorPseudonymSalt === undefined ? filter.columnType : "STRING",
      );
    }
    case "between": {
      if (!Array.isArray(value) || value.length !== 2) {
        throw new Error("'between' operator requires a [start, end] array");
      }

      const [start, end] = value;
      if (Array.isArray(start) || Array.isArray(end)) {
        throw new Error("'between' bounds cannot be arrays");
      }

      const from = builder.filterLiteral(filter.column, start, value);
      return `${col} BETWEEN ${from} AND ${builder.filterLiteral(filter.column, end, value)}`;
    }
  }
}

/**
 * Column SQL for a filter. When `contributorPseudonymSalt` is set the column
 * is wrapped in the deterministic contributor pseudonym so an anonymized
 * picker's pseudonym matches the raw `<contributor>.id`.
 */
function contributorPseudonymColumn(filter: FilterCondition, builder: BaseQueryBuilder): string {
  const col = builder.columnExpression(filter.column);
  if (filter.contributorPseudonymSalt === undefined) {
    return col;
  }
  return builder.contributorPseudonym(col, filter.contributorPseudonymSalt);
}
