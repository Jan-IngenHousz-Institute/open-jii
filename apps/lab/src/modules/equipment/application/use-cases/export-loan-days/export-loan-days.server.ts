import { stringify } from "csv-stringify/sync";
import { and, eq, inArray, sql } from "drizzle-orm";

import { spreadsheetCsv } from "../../../../../common/spreadsheet-csv.ts";
import { domainTransaction } from "../../../../../common/transaction.server.ts";
import type { Actor } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { requireRole } from "../../../../identity/core/rules/auth-policy.ts";
import { loanDaysPeriod } from "../../../core/models/loan-days.ts";
import type { LoanDaysPeriod } from "../../../core/models/loan-days.ts";
import { requireProposalActor } from "../../services/proposal-authorization.server.ts";
import { writeEvent } from "../../services/register-events.server.ts";

/** Actual custody, counted on inclusive UTC calendar dates; expected returns do not end a loan. */
export async function exportLoanDays(db: Database, actor: Actor, input: LoanDaysPeriod) {
  const period = loanDaysPeriod.parse(input);
  return domainTransaction(db, async (tx) => {
    const current = await requireProposalActor(tx, actor);
    requireRole(current.role, "admin");
    const collectionDate = sql`(${s.allocations.startsAt} at time zone 'UTC')::date`;
    const returnDate = sql`(${s.allocations.endedAt} at time zone 'UTC')::date`;
    const rows = await tx
      .select({
        project: sql<string>`coalesce(${s.projects.name}, '(no project)')`,
        instrument_type: s.assetTypes.name,
        units: sql`count(distinct ${s.allocations.assetId})`.mapWith(Number),
        loans: sql`count(*)`.mapWith(Number),
        loan_days:
          sql`sum(least(coalesce(${returnDate}, ${period.end}::date), ${period.end}::date) - greatest(${collectionDate}, ${period.start}::date) + 1)`.mapWith(
            Number,
          ),
      })
      .from(s.allocations)
      .innerJoin(s.assets, eq(s.assets.id, s.allocations.assetId))
      .innerJoin(s.assetTypes, eq(s.assetTypes.id, s.assets.typeId))
      .leftJoin(s.projects, eq(s.projects.id, s.allocations.projectId))
      .where(
        and(
          inArray(s.allocations.status, ["active", "ended"]),
          sql`${collectionDate} <= ${period.end}::date`,
          sql`(${returnDate} is null or ${returnDate} >= ${period.start}::date)`,
        ),
      )
      .groupBy(s.projects.id, s.projects.name, s.assetTypes.id, s.assetTypes.name)
      .orderBy(s.projects.name, s.projects.id, s.assetTypes.name, s.assetTypes.id);
    const csv = stringify(rows, {
      ...spreadsheetCsv,
      columns: ["project", "instrument_type", "units", "loans", "loan_days"],
    });
    await writeEvent(tx, actor.id, "loan_days_exported", null, {
      start: period.start,
      end: period.end,
      timezone: "UTC",
      calendarDates: "inclusive",
      rows: rows.length,
    });
    return csv;
  });
}
