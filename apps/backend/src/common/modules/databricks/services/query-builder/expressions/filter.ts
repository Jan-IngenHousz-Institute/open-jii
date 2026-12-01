import type { BaseQueryBuilder } from "../query-builder.base";
import type { FilterCondition } from "../query-builder.types";

export function decimalPlacesOfFilterValue(value: string): number {
  const match = /^[+-]?(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(value.trim());
  if (!match) return 0;

  const [, whole, fraction = "", exponent = "0"] = match;
  const digits = whole + fraction;
  let end = digits.length;
  while (digits[end - 1] === "0") end--;
  if (end === 0) return 0;

  const scale = fraction.length - (digits.length - end) - Number(exponent);
  // Spark decimals stop at scale 38. Cap even exponents that overflow a JavaScript number.
  return Math.max(0, Math.min(39, scale));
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
      const list = value
        .map((v) => builder.exclusionLiteral(columnSql, filter.column, v))
        .join(", ");
      // A failed numeric cast can put NULL in the list. Only a definite match excludes a row.
      return `(COALESCE(${columnSql} NOT IN (${list}), true) OR ${columnSql} IS NULL)`;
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
