import { useForm } from "@tanstack/react-form";
import { useState } from "react";

import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";

import { loanDaysPeriod } from "../modules/equipment/core/models/loan-days.ts";
import { downloadLoanDays } from "../modules/equipment/presentation/loan-days.functions.ts";

export function LoanDaysExport() {
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const form = useForm({
    defaultValues: { start: "", end: "" },
    onSubmit: async ({ value }) => {
      setError("");
      setResult("");
      const period = loanDaysPeriod.safeParse(value);
      if (!period.success) {
        setError(period.error.issues.map((issue) => issue.message).join(". "));
        return;
      }
      try {
        const csv = await downloadLoanDays({ data: period.data });
        const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
        try {
          const link = document.createElement("a");
          link.href = url;
          link.download = `loan-days_${period.data.start}_${period.data.end}_UTC.csv`;
          link.click();
        } finally {
          URL.revokeObjectURL(url);
        }
        setResult(`CSV downloaded for ${period.data.start} through ${period.data.end} (UTC).`);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "Export failed. Please try again.");
      }
    },
  });
  return (
    <main className="space-y-6">
      <div className="space-y-2">
        <h1>Loan-day export</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">
          Download loan-days per research project and instrument type for in-kind statements.
        </p>
      </div>
      <form
        className="max-w-xl space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          {(["start", "end"] as const).map((name) => (
            <form.Field key={name} name={name}>
              {(field) => (
                <div className="space-y-2">
                  <Label htmlFor={`loan-days-${name}`}>
                    {name === "start" ? "Start date (UTC)" : "End date (UTC)"}
                  </Label>
                  <Input
                    id={`loan-days-${name}`}
                    type="date"
                    required
                    value={field.state.value}
                    onChange={(event) => field.handleChange(event.target.value)}
                    onBlur={field.handleBlur}
                  />
                </div>
              )}
            </form.Field>
          ))}
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <form.Subscribe selector={(state) => state.isSubmitting}>
          {(pending) => (
            <Button type="submit" isLoading={pending}>
              Download CSV
            </Button>
          )}
        </form.Subscribe>
        {result && <output className="block text-sm">{result}</output>}
      </form>
      <section
        aria-label="Loan-day counting rules"
        className="max-w-3xl space-y-3 rounded-md border p-4 text-sm"
      >
        <h2>How the counts work</h2>
        <p>
          All dates are UTC calendar dates. Both the collection and return date count, clipped to
          the chosen start and end dates, which are also included. A same-day loan counts as one
          loan-day. A loan still open counts through the chosen end date; its expected return date
          does not end the count. For open loans, periods ending in the future include days that
          have not happened yet.
        </p>
        <p>
          Units counts distinct instruments in each project and type. Loans counts their allocation
          records overlapping the period, so one instrument borrowed twice counts as one unit and
          two loans. Only active and ended custody counts; planned and cancelled reservations are
          excluded. Each kit child counts as its own instrument and type.
        </p>
        <p>
          Loans without a research project appear under “(no project)”. The CSV contains only the
          project, instrument type, units, loans and loan-days. Every export is audited with the
          chosen period. Only loans recorded in Equipment are included.
        </p>
      </section>
    </main>
  );
}
