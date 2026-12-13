import { useForm } from "@tanstack/react-form";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useId, useRef, useState } from "react";

import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@repo/ui/components/dialog";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";
import { Textarea } from "@repo/ui/components/textarea";

import { recordSeedStockSchema } from "../../modules/seeds/core/models/stock-command.ts";
import type { RecordSeedStockInput } from "../../modules/seeds/core/models/stock-command.ts";
import { parseSeedAmount } from "../../modules/seeds/core/rules/seed-amount.ts";
import type { SeedQueryScope } from "../../modules/seeds/presentation/seeds-query.ts";
import {
  getSeedStock,
  recordSeedStock,
} from "../../modules/seeds/presentation/seeds-stock.functions.ts";
import { LabDialogContent } from "../dialog-focus.tsx";

type Stock = Awaited<ReturnType<typeof getSeedStock>>;
interface FormValues {
  kind: RecordSeedStockInput["kind"];
  correction: "delta" | "count_reset";
  correctsMovementId: string;
  amount: string;
  reason: string;
}
const selectClass =
  "h-9 w-full rounded-md border border-muted-foreground bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring";
const movementName = (kind: string) =>
  kind === "receipt" ? "Received" : kind === "withdrawal" ? "Taken out" : "Correction";
const compact = (amount: string) => amount.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
const utc = (date: Date) => `${new Date(date).toISOString().slice(0, 19).replace("T", " ")} UTC`;

export function SeedStockPanel({
  packetId,
  queryScope,
  onChanged,
}: {
  packetId: string;
  queryScope: SeedQueryScope;
  onChanged: () => Promise<void>;
}) {
  const client = useQueryClient();
  const stock = useQuery({
    queryKey: [...queryScope, "stock", packetId],
    queryFn: () => getSeedStock({ data: { packetId } }),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const [notice, setNotice] = useState("");
  if (!stock.data)
    return (
      <section
        id={`seed-stock-${packetId}`}
        className="space-y-3 rounded-lg border bg-card p-4 sm:p-6"
        aria-label="Stock"
      >
        <h2>Stock</h2>
        {stock.isError ? (
          <>
            <p role="alert">Stock could not be loaded. Check your access or retry.</p>
            <Button variant="outline" onClick={() => void stock.refetch()}>
              Retry stock
            </Button>
          </>
        ) : (
          <output>Loading stock…</output>
        )}
      </section>
    );
  const packet = stock.data;
  return (
    <section
      id={`seed-stock-${packetId}`}
      className="min-w-0 space-y-4 rounded-lg border bg-card p-4 sm:p-6"
      aria-label={`Stock for packet ${packet.code}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2>Stock · {packet.code}</h2>
          <p className="text-2xl font-semibold">
            {stock.isError
              ? "Unavailable"
              : packet.balance === null
                ? "Unknown"
                : `${packet.balance} ${packet.unit}`}
          </p>
        </div>
        <StockDialog
          packet={packet}
          disabled={stock.isError}
          refresh={() => {
            void stock.refetch();
          }}
          recorded={async () => {
            setNotice("Stock recorded.");
            try {
              await client.invalidateQueries({
                queryKey: [...queryScope, "stock", packetId],
              });
              await onChanged();
            } catch {
              setNotice("Stock recorded. Refresh to see the current balance.");
            }
          }}
        />
      </div>
      {notice && <output className="block text-sm">{notice}</output>}
      {stock.isError && (
        <div className="space-y-2">
          <p role="alert">Stock could not be refreshed. The history below was loaded earlier.</p>
          <Button variant="outline" onClick={() => void stock.refetch()}>
            Refresh stock
          </Button>
        </div>
      )}
      {packet.balance === null && (
        <p className="text-sm text-muted-foreground">
          Record a first receipt to establish the balance. Enter 0 if you counted none.
        </p>
      )}
      <p className="text-sm text-muted-foreground">
        Unit:{" "}
        {packet.unit === "grams" ? "grams (up to three decimal places)" : "seeds (whole numbers)"}.
        The packet unit is permanent.
      </p>
      <details>
        <summary className="cursor-pointer rounded-sm font-medium focus-visible:outline-2 focus-visible:outline-ring">
          Stock history ({packet.movements.length})
        </summary>
        {!packet.movements.length ? (
          <p className="pt-3 text-sm text-muted-foreground">No stock movements recorded.</p>
        ) : (
          <ol className="mt-3 space-y-3">
            {[...packet.movements].reverse().map((row, index) => (
              <li key={row.id} className="min-w-0 space-y-1 border-t pt-3 text-sm">
                <p className="font-medium">
                  Movement {packet.movements.length - index} · {movementName(row.kind)} ·{" "}
                  {compact(row.delta)} {packet.unit}
                </p>
                <p>
                  {row.before ?? "Unknown"} → {row.after} {packet.unit}
                </p>
                <p className="break-words whitespace-pre-wrap">{row.reason}</p>
                <time
                  className="text-muted-foreground"
                  dateTime={new Date(row.createdAt).toISOString()}
                >
                  {utc(row.createdAt)}
                </time>
                {row.correctsMovementId && (
                  <p className="text-muted-foreground">
                    Corrects an earlier movement; the original is retained.
                  </p>
                )}
              </li>
            ))}
          </ol>
        )}
      </details>
    </section>
  );
}

function StockDialog({
  packet,
  disabled,
  recorded,
  refresh,
}: {
  packet: Stock;
  disabled: boolean;
  recorded: () => Promise<void>;
  refresh: () => void;
}) {
  const id = useId();
  const errorRef = useRef<HTMLParagraphElement>(null);
  const submit = useServerFn(recordSeedStock);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [submission, setSubmission] = useState<RecordSeedStockInput | null>(null);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  // Radix reads each control.disabled, so mirror the fieldset lock on controls.
  const controlsDisabled = busy || uncertain;
  const initial: FormValues = {
    kind: "receipt",
    correction: "delta",
    correctsMovementId: "",
    amount: "",
    reason: "",
  };
  const form = useForm({
    defaultValues: initial,
    onSubmit: async ({ value }) => {
      try {
        const common = {
          requestId,
          packetId: packet.id,
          amount: value.amount,
          reason: value.reason,
        };
        const data = recordSeedStockSchema.parse(
          value.kind === "correction"
            ? {
                ...common,
                kind: "correction",
                correction: value.correction,
                correctsMovementId: value.correctsMovementId,
              }
            : { ...common, kind: value.kind },
        );
        await send(data);
      } catch {
        setError("Check the stock details before recording.");
        requestAnimationFrame(() => errorRef.current?.focus());
      }
    },
  });
  async function send(data: RecordSeedStockInput) {
    setSubmission(data);
    setError("");
    setBusy(true);
    try {
      const result = await submit({ data });
      if (!result.ok) {
        setSubmission(null);
        setUncertain(false);
        if (result.code === "command_conflict") {
          setRequestId(crypto.randomUUID());
          form.reset();
          setError(
            "An earlier attempt was already recorded. Check stock history before recording another change.",
          );
        } else setError(result.error);
        refresh();
        requestAnimationFrame(() => errorRef.current?.focus());
        return;
      }
      setSubmission(null);
      setUncertain(false);
      setRequestId(crypto.randomUUID());
      form.reset();
      setOpen(false);
      await recorded();
    } catch {
      setUncertain(true);
      setError(
        "The result could not be confirmed. Retry these same details to avoid recording stock twice.",
      );
      requestAnimationFrame(() => errorRef.current?.focus());
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button disabled={disabled && !uncertain}>
          {uncertain ? "Retry stock record" : "Record stock"}
        </Button>
      </DialogTrigger>
      <LabDialogContent>
        <DialogHeader>
          <DialogTitle>Record stock</DialogTitle>
          <DialogDescription>
            Packet {packet.code}. Available:{" "}
            {packet.balance === null ? "Unknown" : `${packet.balance} ${packet.unit}`}. Every change
            is retained in history.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (!busy && uncertain && submission) {
              // Replay the captured request even if a refetch changed the
              // current balance. Revalidating would block a committed withdrawal.
              void send(submission);
            } else if (!busy)
              void form.handleSubmit().then(() =>
                requestAnimationFrame(() => {
                  document
                    .getElementById(`${id}-form`)
                    ?.querySelector<HTMLElement>('[aria-invalid="true"]')
                    ?.focus();
                }),
              );
          }}
          id={`${id}-form`}
        >
          <form.Subscribe selector={(state) => state.values}>
            {(values) => (
              <fieldset disabled={controlsDisabled} className="min-w-0 space-y-4">
                <form.Field name="kind">
                  {(field) => (
                    <div className="space-y-2">
                      <Label htmlFor={`${id}-kind`}>Action</Label>
                      <select
                        disabled={controlsDisabled}
                        id={`${id}-kind`}
                        className={selectClass}
                        value={field.state.value}
                        onChange={(event) => {
                          const next = event.target.value;
                          if (next !== "receipt" && next !== "withdrawal" && next !== "correction")
                            return;
                          field.handleChange(next);
                          form.setFieldValue("amount", "");
                          setError("");
                          if (next === "correction")
                            form.setFieldValue(
                              "correctsMovementId",
                              packet.movements.at(-1)?.id ?? "",
                            );
                        }}
                      >
                        <option value="receipt">Seed received</option>
                        <option value="withdrawal" disabled={packet.balance === null}>
                          Seed taken out
                        </option>
                        <option
                          value="correction"
                          disabled={packet.balance === null || !packet.movements.length}
                        >
                          Stock correction
                        </option>
                      </select>
                    </div>
                  )}
                </form.Field>
                {values.kind === "correction" && (
                  <>
                    <form.Field
                      name="correctsMovementId"
                      validators={{
                        onSubmit: ({ value }) =>
                          !value ? "Choose the original movement" : undefined,
                      }}
                    >
                      {(field) => (
                        <div className="space-y-2">
                          <Label htmlFor={`${id}-original`}>Movement being corrected</Label>
                          <select
                            disabled={controlsDisabled}
                            id={`${id}-original`}
                            className={selectClass}
                            value={field.state.value}
                            required
                            aria-invalid={field.state.meta.errors.length > 0}
                            aria-describedby={`${id}-original-error`}
                            onChange={(event) => field.handleChange(event.target.value)}
                          >
                            <option value="">Choose a movement</option>
                            {[...packet.movements].reverse().map((row, index) => (
                              <option key={row.id} value={row.id}>
                                Movement {packet.movements.length - index} ·{" "}
                                {movementName(row.kind)} {compact(row.delta)} {packet.unit} ·{" "}
                                {utc(row.createdAt)}
                              </option>
                            ))}
                          </select>
                          <p
                            id={`${id}-original-error`}
                            role="alert"
                            className="text-sm text-destructive"
                          >
                            {field.state.meta.errors.join(", ")}
                          </p>
                        </div>
                      )}
                    </form.Field>
                    <form.Field name="correction">
                      {(field) => (
                        <div className="space-y-2">
                          <Label htmlFor={`${id}-correction`}>Correction type</Label>
                          <select
                            disabled={controlsDisabled}
                            id={`${id}-correction`}
                            className={selectClass}
                            value={field.state.value}
                            onChange={(event) => {
                              if (
                                event.target.value === "delta" ||
                                event.target.value === "count_reset"
                              ) {
                                field.handleChange(event.target.value);
                                form.setFieldValue("amount", "");
                              }
                            }}
                          >
                            <option value="delta">Adjust by an amount</option>
                            <option value="count_reset">Set counted balance</option>
                          </select>
                        </div>
                      )}
                    </form.Field>
                  </>
                )}
                <form.Field
                  name="amount"
                  validators={{
                    onSubmit: ({ value }) => {
                      try {
                        const negative =
                          values.kind === "correction" &&
                          values.correction === "delta" &&
                          value.startsWith("-");
                        const amount = parseSeedAmount(
                          negative ? value.slice(1) : value,
                          packet.unit,
                        );
                        if (
                          (values.kind === "withdrawal" ||
                            (values.kind === "correction" && values.correction === "delta")) &&
                          amount === 0n
                        )
                          return "Enter a nonzero amount";
                        if (
                          values.kind === "withdrawal" &&
                          packet.balance !== null &&
                          amount > parseSeedAmount(packet.balance, packet.unit)
                        )
                          return `Available: ${packet.balance} ${packet.unit}`;
                      } catch (reason) {
                        return reason instanceof Error ? reason.message : "Check the amount";
                      }
                    },
                  }}
                >
                  {(field) => (
                    <div className="space-y-2">
                      <Label htmlFor={`${id}-amount`}>
                        {values.kind === "receipt"
                          ? "Amount received"
                          : values.kind === "withdrawal"
                            ? "Amount taken out"
                            : values.correction === "count_reset"
                              ? "Counted balance"
                              : "Change to balance"}{" "}
                        ({packet.unit})
                      </Label>
                      <Input
                        disabled={controlsDisabled}
                        className="border-muted-foreground"
                        id={`${id}-amount`}
                        name="amount"
                        inputMode="decimal"
                        value={field.state.value}
                        onChange={(event) => field.handleChange(event.target.value)}
                        onBlur={field.handleBlur}
                        required
                        maxLength={24}
                        aria-invalid={field.state.meta.errors.length > 0}
                        aria-describedby={`${id}-amount-hint ${id}-amount-error`}
                      />
                      <p id={`${id}-amount-hint`} className="text-sm text-muted-foreground">
                        {values.kind === "correction" && values.correction === "delta"
                          ? "Use a minus sign to reduce stock."
                          : values.kind === "receipt"
                            ? "Zero establishes a known empty balance."
                            : "Enter a nonnegative amount."}{" "}
                        {packet.unit === "grams"
                          ? "Up to three decimal places."
                          : "Whole seeds only."}
                      </p>
                      <p
                        id={`${id}-amount-error`}
                        role="alert"
                        className="text-sm text-destructive"
                      >
                        {field.state.meta.errors.join(", ")}
                      </p>
                    </div>
                  )}
                </form.Field>
                <form.Field
                  name="reason"
                  validators={{
                    onSubmit: ({ value }) =>
                      !value.trim()
                        ? "Enter a reason"
                        : value.trim().length > 2000
                          ? "Use at most 2000 characters"
                          : undefined,
                  }}
                >
                  {(field) => (
                    <div className="space-y-2">
                      <Label htmlFor={`${id}-reason`}>Reason</Label>
                      <Textarea
                        disabled={controlsDisabled}
                        className="border-muted-foreground"
                        id={`${id}-reason`}
                        value={field.state.value}
                        onChange={(event) => field.handleChange(event.target.value)}
                        onBlur={field.handleBlur}
                        required
                        maxLength={2000}
                        aria-invalid={field.state.meta.errors.length > 0}
                        aria-describedby={`${id}-reason-error`}
                      />
                      <p
                        role="alert"
                        id={`${id}-reason-error`}
                        className="text-sm text-destructive"
                      >
                        {field.state.meta.errors.join(", ")}
                      </p>
                    </div>
                  )}
                </form.Field>
                {values.kind === "correction" && (
                  <p className="text-sm text-muted-foreground">
                    This adds a correction to the balance. The original stays in history.
                  </p>
                )}
              </fieldset>
            )}
          </form.Subscribe>
          {error && (
            <p ref={errorRef} tabIndex={-1} role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {uncertain && (
            <p className="text-sm">
              Retry these same details before leaving this page or recording another change. Closing
              this form keeps them available here.
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-3">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Close
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Recording…" : uncertain ? "Retry same submission" : "Record stock"}
            </Button>
          </div>
        </form>
      </LabDialogContent>
    </Dialog>
  );
}
