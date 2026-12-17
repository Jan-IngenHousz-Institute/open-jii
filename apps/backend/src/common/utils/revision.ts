import { staleSourceError } from "@repo/api/shared/revision";
import { sql } from "@repo/database";
import type { AnyColumn } from "@repo/database";

import { AppError } from "./fp-utils";

export function hasChanges(data: object) {
  return Object.entries(data).some(
    ([key, value]) => key !== "expectedRevision" && value !== undefined,
  );
}

export function staleSource() {
  return AppError.conflict(staleSourceError.stale_source.message, "stale_source");
}

// The API accepts arbitrary positive decimal strings. Don't coerce to JS numbers or overflow bigint.
export function expectedRevision(column: AnyColumn, expected: string | undefined) {
  return expected === undefined ? undefined : sql`${column}::text = ${expected}`;
}
