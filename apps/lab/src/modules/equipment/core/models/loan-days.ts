import { z } from "zod";

// PostgreSQL calendar dates have no year zero.
const date = z.iso.date().refine((value) => value >= "0001-01-01", "Choose a valid calendar date");
export const loanDaysPeriod = z
  .object({ start: date, end: date })
  .refine((value) => value.start <= value.end, {
    message: "End date must be on or after start date",
    path: ["end"],
  });
export type LoanDaysPeriod = z.infer<typeof loanDaysPeriod>;
