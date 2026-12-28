import { sql } from "@repo/database";
import type { AnyColumn, SQL } from "@repo/database";

/** Matches a row still at the revision the caller read; no condition when they sent none. */
export function atRevision(column: AnyColumn, expected: string | undefined): SQL | undefined {
  return expected === undefined ? undefined : sql`${column}::text = ${expected}`;
}
