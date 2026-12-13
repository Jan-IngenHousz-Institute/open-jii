import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";

import { database } from "../../../db/client.server.ts";
import { ensureAdmin } from "../../identity/presentation/auth.functions.ts";
import { exportLoanDays } from "../application/use-cases/export-loan-days/export-loan-days.server.ts";
import { loanDaysPeriod } from "../core/models/loan-days.ts";

// POST because every generated export writes an audit event.
export const downloadLoanDays = createServerFn({ method: "POST" })
  .validator(loanDaysPeriod)
  .handler(async ({ data }) => {
    const session = await ensureAdmin();
    setResponseHeader("Cache-Control", "no-store");
    return exportLoanDays(database().db, session.user, data);
  });
