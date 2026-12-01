import type {
  ExperimentDataFilter,
  ExperimentDataFilterOperator,
  ExperimentDataFilterValue,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import { zExperimentDataFilter } from "@repo/api/domains/experiment/data/experiment-data.schema";
import type { ExperimentDataColumn } from "@repo/api/domains/experiment/data/experiment-data.schema";
import { getColumnKind } from "@repo/api/transforms/column-type-utils";
import type { ColumnKind } from "@repo/api/transforms/column-type-utils";

export interface OperatorChoice {
  value: ExperimentDataFilterOperator;
  label: string;
}

export type OperatorValueShape = "scalar" | "tuple" | "array";

const NOT_IN_OPERATOR: OperatorChoice = { value: "not_in", label: "not in" };

const NUMERIC_OPERATORS: OperatorChoice[] = [
  { value: "equals", label: "=" },
  { value: "not_equals", label: "≠" },
  { value: "greater_than", label: ">" },
  { value: "less_than", label: "<" },
  { value: "greater_than_or_equal", label: "≥" },
  { value: "less_than_or_equal", label: "≤" },
  { value: "between", label: "between" },
  { value: "in", label: "in" },
  NOT_IN_OPERATOR,
];

const TEMPORAL_OPERATORS: OperatorChoice[] = [
  { value: "equals", label: "is on" },
  { value: "not_equals", label: "is not" },
  { value: "greater_than", label: "after" },
  { value: "less_than", label: "before" },
  { value: "greater_than_or_equal", label: "on or after" },
  { value: "less_than_or_equal", label: "on or before" },
  { value: "between", label: "between" },
  { value: "in", label: "in" },
];

const CATEGORICAL_OPERATORS: OperatorChoice[] = [
  { value: "equals", label: "is" },
  { value: "not_equals", label: "is not" },
  { value: "contains", label: "contains" },
  { value: "in", label: "in" },
  NOT_IN_OPERATOR,
];

const UNKNOWN_OPERATORS: OperatorChoice[] = [
  { value: "equals", label: "=" },
  { value: "not_equals", label: "≠" },
  { value: "greater_than", label: ">" },
  { value: "less_than", label: "<" },
  { value: "greater_than_or_equal", label: "≥" },
  { value: "less_than_or_equal", label: "≤" },
  { value: "between", label: "between" },
  { value: "contains", label: "contains" },
  { value: "in", label: "in" },
  NOT_IN_OPERATOR,
];

export const ALL_OPERATORS = UNKNOWN_OPERATORS;

export function operatorsForKind(kind: ColumnKind | undefined): OperatorChoice[] {
  if (kind === "numeric") {
    return NUMERIC_OPERATORS;
  }
  if (kind === "temporal") {
    return TEMPORAL_OPERATORS;
  }
  if (kind === "categorical") {
    return CATEGORICAL_OPERATORS;
  }
  return UNKNOWN_OPERATORS;
}

export function operatorsForColumn(column: ExperimentDataColumn | undefined): OperatorChoice[] {
  return operatorsForKind(column ? getColumnKind(column.type_text) : undefined);
}

export function filterOperatorLabel(
  operator: ExperimentDataFilterOperator,
  t: (key: string) => string,
  fallback: string = operator,
): string {
  return operator === "not_in" ? t("dataFilters.operatorNotIn") : fallback;
}

export function coerceOperatorForColumn(
  operator: ExperimentDataFilterOperator,
  column: ExperimentDataColumn | undefined,
): ExperimentDataFilterOperator {
  const allowed = operatorsForColumn(column).map((o) => o.value);
  return allowed.includes(operator) ? operator : "equals";
}

export function operatorValueShape(op: ExperimentDataFilterOperator): OperatorValueShape {
  if (op === "between") {
    return "tuple";
  }
  if (op === "in" || op === "not_in") {
    return "array";
  }
  return "scalar";
}

export function defaultValueForOperator(
  op: ExperimentDataFilterOperator,
): ExperimentDataFilterValue {
  return operatorValueShape(op) === "scalar" ? "" : [];
}

/** Best-fit operator for a column based on its column kind. */
export function defaultOperatorForColumn(
  column: ExperimentDataColumn | undefined,
): ExperimentDataFilterOperator {
  const kind = column ? getColumnKind(column.type_text) : undefined;
  if (kind === "temporal") {
    return "between";
  }
  if (kind === "categorical") {
    return "in";
  }
  return "equals";
}

export type FilterIssue =
  | "rangeMissingEnd"
  | "rangeMissingStart"
  | "rangeReversed"
  | "invalidValue";

export type FilterClassification =
  | { status: "unset" }
  | { status: "applied"; filter: ExperimentDataFilter }
  | { status: "invalid"; reason: FilterIssue };

interface FilterDraft {
  column: string;
  operator: ExperimentDataFilterOperator;
  value: ExperimentDataFilterValue | undefined;
}

export function hasNonNumericListValue(value: ExperimentDataFilterValue | undefined): boolean {
  return (
    Array.isArray(value) &&
    value.some(
      (entry) => typeof entry === "string" && (!entry.trim() || !Number.isFinite(Number(entry))),
    )
  );
}

export function isInvalidNumericExclusion(
  operator: ExperimentDataFilterOperator,
  value: ExperimentDataFilterValue | undefined,
  column: ExperimentDataColumn | undefined,
): boolean {
  return (
    operator === "not_in" &&
    getColumnKind(column?.type_text) === "numeric" &&
    hasNonNumericListValue(value)
  );
}

/**
 * Whether a filter as the user left it applies, is still empty, or is invalid and why, so a caller
 * can say why a filter was skipped. The schema decides validity, except that a range must also run
 * from low to high: the schema can't require that without rejecting already-saved reversed ranges.
 */
export function classifyFilter(
  { column, operator, value }: FilterDraft,
  metadata?: ExperimentDataColumn,
): FilterClassification {
  if (value === undefined || isEmptyValue(value)) {
    return { status: "unset" };
  }
  if (operator === "between" && Array.isArray(value)) {
    const [start, end] = value;
    const hasStart = !isEmptyBound(start);
    const hasEnd = !isEmptyBound(end);
    if (!hasStart && !hasEnd) {
      return { status: "unset" };
    }
    if (!hasEnd) {
      return { status: "invalid", reason: "rangeMissingEnd" };
    }
    if (!hasStart) {
      return { status: "invalid", reason: "rangeMissingStart" };
    }
  }

  const filter: ExperimentDataFilter = { column, operator, value };
  if (
    isInvalidNumericExclusion(operator, value, metadata) ||
    !zExperimentDataFilter.safeParse(filter).success
  ) {
    return { status: "invalid", reason: "invalidValue" };
  }
  if (operator === "between" && Array.isArray(value) && isReversedRange(value[0], value[1])) {
    return { status: "invalid", reason: "rangeReversed" };
  }
  return { status: "applied", filter };
}

function isEmptyValue(value: ExperimentDataFilterValue): boolean {
  return value === "" || (Array.isArray(value) && value.length === 0);
}

function isEmptyBound(bound: unknown): boolean {
  return bound === undefined || bound === null || bound === "";
}

// Numbers held as text must compare as numbers: Date.parse reads "1" and "50" as years. Text that
// is neither a number nor a date parses to NaN, and comparing NaN is always false.
function isReversedRange(start: string | number, end: string | number): boolean {
  const startNumber = Number(start);
  const endNumber = Number(end);
  if (Number.isFinite(startNumber) && Number.isFinite(endNumber)) {
    return startNumber > endNumber;
  }
  return Date.parse(String(start)) > Date.parse(String(end));
}
