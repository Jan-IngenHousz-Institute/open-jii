import { z } from "zod";
// Inclusive loan dates, independent of browser locale and daylight-saving time.
export function loanDays(collectOn: string, returnBy: string) {
  const start = z.iso.date().parse(collectOn);
  const end = z.iso.date().parse(returnBy);
  if (end < start) throw new Error("Return by must be on or after Collect on");
  return (Date.parse(end) - Date.parse(start)) / 86400000 + 1;
}
export function loanWindow(collectOn: string, returnBy: string) {
  loanDays(collectOn, returnBy);
  return {
    startsAt: new Date(`${collectOn}T00:00:00.000Z`),
    endsAt: new Date(`${returnBy}T23:59:00.000Z`),
  };
}
