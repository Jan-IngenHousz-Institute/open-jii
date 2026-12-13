import { useForm } from "@tanstack/react-form";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useRef, useState } from "react";

import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";
import { Textarea } from "@repo/ui/components/textarea";

import {
  germinationDefinition,
  observationDefinition,
} from "../../modules/seeds/core/models/observation.ts";
import {
  formatObservationDecimal,
  observationDecimal,
} from "../../modules/seeds/core/rules/observation-decimal.ts";
import { observationErrorMessage } from "../../modules/seeds/core/rules/observation-error.ts";
import { validateObservationValue } from "../../modules/seeds/core/rules/observation-value.ts";
import {
  getSeedLotObservations,
  getSeedObservationTypes,
  getSeedSowingObservations,
  recordSeedObservation,
} from "../../modules/seeds/presentation/seeds-observations.functions.ts";

type Observation = Awaited<ReturnType<typeof getSeedLotObservations>>[number];
type Definition = typeof germinationDefinition & {
  id: string;
  version: number;
};
export interface SeedLotObservationsProps {
  lotId: string;
  queryScope: readonly ["seeds", string, string];
  onChanged: () => Promise<void>;
}
type ObservationTarget = { lotId: string; sowingId?: never } | { sowingId: string; lotId?: never };
export function SeedLotObservations({ lotId, ...props }: SeedLotObservationsProps) {
  return <SeedObservations target={{ lotId }} {...props} />;
}
export function SeedSowingObservations({
  sowingId,
  ...props
}: Omit<SeedLotObservationsProps, "lotId"> & { sowingId: string }) {
  return <SeedObservations target={{ sowingId }} {...props} />;
}
function SeedObservations({
  target,
  queryScope,
  onChanged,
}: {
  target: ObservationTarget;
  queryScope: SeedLotObservationsProps["queryScope"];
  onChanged: () => Promise<void>;
}) {
  const queryClient = useQueryClient();
  const readLot = useServerFn(getSeedLotObservations);
  const readSowing = useServerFn(getSeedSowingObservations);
  const readTypes = useServerFn(getSeedObservationTypes);
  const observations = useQuery({
    queryKey: [
      ...queryScope,
      target.lotId ? "observations" : "sowing-observations",
      target.lotId ?? target.sowingId,
    ],
    queryFn: async () => {
      if (target.lotId)
        return {
          observations: await readLot({ data: { lotId: target.lotId } }),
          target: null,
        };
      if (target.sowingId) return readSowing({ data: { sowingId: target.sowingId } });
      throw new Error("Choose an observation target");
    },
  });
  const rows = observations.data?.observations;
  const headingId = target.lotId ? "lot-observations-heading" : "sowing-observations-heading";

  const types = useQuery({
    queryKey: [...queryScope, "observation-types"],
    queryFn: () => readTypes(),
  });
  const viewKey = JSON.stringify([...queryScope, target]);
  const [selection, setSelection] = useState<{
    key: string;
    row: Observation;
  } | null>(null);
  const correcting = selection?.key === viewKey ? selection.row : null;
  const replaced = new Map(
    rows?.filter((row) => row.correctsId).map((row) => [row.correctsId, row]),
  );
  const definitions: Definition[] = [
    {
      ...germinationDefinition,
      id: "germination",
      version: 1,
    },
    ...(types.data ?? []).filter((type) => !type.builtinKey),
  ];
  async function changed() {
    await queryClient.invalidateQueries({ queryKey: queryScope });
    await onChanged();
    setSelection(null);
  }
  return (
    <section className="space-y-4" aria-labelledby={headingId}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={headingId}>{target.lotId ? "Observations" : "Sowing observations"}</h2>
        <Link to="/seeds/settings/observation-types" className="text-sm underline">
          Manage observation types
        </Link>
      </div>
      {observations.data?.target && (
        <div className="space-y-1 text-sm">
          <p>
            Plot{" "}
            <span className="font-mono whitespace-pre-wrap">
              {observations.data.target.identifier}
            </span>{" "}
            · Replicate{" "}
            <span className="font-mono whitespace-pre-wrap">
              {observations.data.target.replicate || "—"}
            </span>{" "}
            · Sown {observations.data.target.sownOn} (UTC)
          </p>
          {observations.data.target.cancelled && (
            <p className="font-medium">
              Sowing cancelled. Observations remain available for this sowing.
            </p>
          )}
        </div>
      )}
      <p className="text-sm text-muted-foreground">
        Recording an observation never changes stock. Withdraw seed used for a test separately.
      </p>
      {(observations.error || types.error) && (
        <p role="alert">Observations could not be loaded. Refresh to retry.</p>
      )}
      {observations.isPending || types.isPending ? (
        <output>Loading observations…</output>
      ) : (
        <ObservationForm
          key={`${viewKey}-${correcting?.id ?? "new"}`}
          target={target}
          definitions={definitions}
          correcting={correcting}
          onSaved={changed}
          onCancel={() => setSelection(null)}
        />
      )}
      <div className="space-y-3">
        <h3>Earlier observations</h3>
        {rows?.length === 0 && (
          <p className="text-sm text-muted-foreground">
            No observations have been recorded on this {target.lotId ? "lot" : "sowing"}.
          </p>
        )}
        {rows?.map((row) => (
          <article key={row.id} className="space-y-2 rounded-lg border p-4">
            <div className="flex flex-wrap justify-between gap-2">
              <h4 className="font-medium">
                {row.definition.name} · {observationLabel(row)}
              </h4>
              <span className="text-sm">{row.observedDate}</span>
            </div>
            <p className="text-sm whitespace-pre-wrap">{row.method}</p>
            <p className="text-sm text-muted-foreground">
              Recorded by {row.actorName} ·{" "}
              {new Date(row.createdAt).toISOString().replace("T", " ").slice(0, 19)} UTC ·
              definition version {row.definition.version}
            </p>
            {row.correctsId && (
              <p className="text-sm">Correction of an earlier observation. Reason: {row.reason}</p>
            )}
            {replaced.has(row.id) ? (
              <p className="text-sm">
                Original retained. Corrected by {replaced.get(row.id)?.actorName}:{" "}
                {replaced.get(row.id)?.reason}
              </p>
            ) : (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setSelection({ key: viewKey, row })}
              >
                Correct observation
              </Button>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
export function observationLabel(row: Pick<Observation, "value" | "numericValue" | "definition">) {
  if (typeof row.value === "object")
    return `${row.value.germinated} of ${row.value.tested} germinated · ${row.numericValue ? formatObservationDecimal(observationDecimal(row.numericValue)) : "0"}%`;
  if (typeof row.value === "boolean") return row.value ? "Yes" : "No";
  return `${row.value}${row.definition.unit ? ` ${row.definition.unit}` : ""}`;
}
function ObservationForm({
  target,
  definitions,
  correcting,
  onSaved,
  onCancel,
}: {
  target: ObservationTarget;
  definitions: Definition[];
  correcting: Observation | null;
  onSaved: () => Promise<void>;
  onCancel: () => void;
}) {
  const [selected, setSelected] = useState(correcting?.definitionVersionId ?? "germination");
  const historic = correcting
    ? {
        ...observationDefinition.parse({
          name: correcting.definition.name,
          valueKind: correcting.definition.valueKind,
          unit: correcting.definition.unit,
          min: correcting.definition.min,
          max: correcting.definition.max,
        }),
        id: correcting.definition.id,
        version: correcting.definition.version,
      }
    : null;
  const missingDefinition = !historic && !definitions.some((type) => type.id === selected);
  const definition = historic ?? definitions.find((type) => type.id === selected) ?? definitions[0];
  const save = useServerFn(recordSeedObservation);
  const [error, setError] = useState("");
  const request = useRef({ key: "", id: "" });
  const form = useForm({
    defaultValues: {
      observedDate: correcting?.observedDate ?? new Date().toISOString().slice(0, 10),
      method: correcting?.method ?? "",
      value: correcting && typeof correcting.value !== "object" ? String(correcting.value) : "",
      tested:
        correcting && typeof correcting.value === "object" ? String(correcting.value.tested) : "",
      germinated:
        correcting && typeof correcting.value === "object"
          ? String(correcting.value.germinated)
          : "",
      reason: "",
    },
    onSubmit: async ({ value }) => {
      setError("");
      if (missingDefinition) {
        setError("Definition changed. Choose its current version before saving");
        return;
      }
      try {
        const raw =
          definition.valueKind === "germination"
            ? {
                tested: value.tested === "" ? NaN : Number(value.tested),
                germinated: value.germinated === "" ? NaN : Number(value.germinated),
              }
            : definition.valueKind === "boolean"
              ? value.value === "true"
                ? true
                : value.value === "false"
                  ? false
                  : null
              : value.value;
        const validated = validateObservationValue(definition, raw);
        const data = {
          ...target,
          definitionVersionId: definition.id,
          observedDate: value.observedDate,
          method: value.method,
          value: validated.value,
          ...(correcting ? { correctsId: correcting.id, reason: value.reason } : {}),
        };
        const key = JSON.stringify(data);
        if (request.current.key !== key) request.current = { key, id: crypto.randomUUID() };
        await save({ data: { ...data, requestId: request.current.id } });
        await onSaved();
        form.reset();
        request.current = { key: "", id: "" };
      } catch (reason) {
        setError(observationErrorMessage(reason));
      }
    },
  });
  return (
    <form
      className="space-y-4 rounded-lg border bg-card p-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <h3>{correcting ? "Correct observation" : "Record an observation"}</h3>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="observation-type">Observation type</Label>
          <select
            id="observation-type"
            className="h-10 w-full rounded-md border border-input bg-background px-3"
            value={selected}
            disabled={!!correcting}
            onChange={(event) => {
              setSelected(event.target.value);
              form.setFieldValue("value", "");
              form.setFieldValue("tested", "");
              form.setFieldValue("germinated", "");
              setError("");
            }}
          >
            {missingDefinition && (
              <option value={selected} disabled>
                Definition changed. Choose a current version
              </option>
            )}
            {historic ? (
              <option value={historic.id}>
                {historic.name} · version {historic.version}
              </option>
            ) : (
              definitions.map((type) => (
                <option key={type.id} value={type.id}>
                  {type.name}
                  {type.unit ? ` · ${type.unit}` : ""} · version {type.version}
                </option>
              ))
            )}
          </select>
        </div>
        <form.Field name="observedDate">
          {(field) => (
            <div className="space-y-2">
              <Label htmlFor="observation-date">Date observed</Label>
              <Input
                id="observation-date"
                type="date"
                required
                value={field.state.value}
                onChange={(event) => field.handleChange(event.target.value)}
              />
            </div>
          )}
        </form.Field>
        {definition.valueKind === "germination" ? (
          <>
            <form.Field name="tested">
              {(field) => (
                <div className="space-y-2">
                  <Label htmlFor="observation-tested">Tested seeds</Label>
                  <Input
                    id="observation-tested"
                    type="number"
                    min="1"
                    max="1000000000"
                    step="1"
                    required
                    value={field.state.value}
                    onChange={(event) => field.handleChange(event.target.value)}
                  />
                </div>
              )}
            </form.Field>
            <form.Field name="germinated">
              {(field) => (
                <div className="space-y-2">
                  <Label htmlFor="observation-germinated">Germinated seeds</Label>
                  <Input
                    id="observation-germinated"
                    type="number"
                    min="0"
                    max="1000000000"
                    step="1"
                    required
                    value={field.state.value}
                    onChange={(event) => field.handleChange(event.target.value)}
                  />
                </div>
              )}
            </form.Field>
            <form.Subscribe selector={(state) => [state.values.tested, state.values.germinated]}>
              {([tested, germinated]) => {
                let rate = "Enter counts to calculate the rate";
                try {
                  if (tested !== "" && germinated !== "")
                    rate = `Calculated rate: ${
                      validateObservationValue(germinationDefinition, {
                        tested: Number(tested),
                        germinated: Number(germinated),
                      }).numericValue
                    }%`;
                } catch {
                  rate = "Germinated count must be between zero and tested count";
                }
                return <output className="self-end text-sm">{rate}</output>;
              }}
            </form.Subscribe>
          </>
        ) : (
          <form.Field name="value">
            {(field) => (
              <div className="space-y-2">
                <Label htmlFor="observation-value">
                  Value{definition.unit ? ` (${definition.unit})` : ""}
                </Label>
                {definition.valueKind === "boolean" ? (
                  <select
                    id="observation-value"
                    required
                    className="h-10 w-full rounded-md border border-input bg-background px-3"
                    value={field.state.value}
                    onChange={(event) => field.handleChange(event.target.value)}
                  >
                    <option value="">Choose…</option>
                    <option value="true">Yes</option>
                    <option value="false">No</option>
                  </select>
                ) : (
                  <Input
                    id="observation-value"
                    type={definition.valueKind === "date" ? "date" : "text"}
                    inputMode={definition.valueKind === "number" ? "decimal" : undefined}
                    maxLength={2000}
                    required
                    value={field.state.value}
                    onChange={(event) => field.handleChange(event.target.value)}
                  />
                )}{" "}
                {(definition.min !== null || definition.max !== null) && (
                  <p className="text-sm text-muted-foreground">
                    Allowed range: {definition.min ?? "no minimum"} to{" "}
                    {definition.max ?? "no maximum"}
                  </p>
                )}
              </div>
            )}
          </form.Field>
        )}
        <form.Field name="method">
          {(field) => (
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="observation-method">Method</Label>
              <Textarea
                id="observation-method"
                required
                maxLength={1000}
                value={field.state.value}
                onChange={(event) => field.handleChange(event.target.value)}
              />
            </div>
          )}
        </form.Field>
        {correcting && (
          <form.Field name="reason">
            {(field) => (
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="observation-reason">Reason for correction</Label>
                <Textarea
                  id="observation-reason"
                  required
                  maxLength={1000}
                  value={field.state.value}
                  onChange={(event) => field.handleChange(event.target.value)}
                />
                <p className="text-sm text-muted-foreground">
                  The original observation and definition stay unchanged.
                </p>
              </div>
            )}
          </form.Field>
        )}
      </div>
      {error && (
        <p role="alert" className="whitespace-pre-wrap text-destructive">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <form.Subscribe selector={(state) => state.isSubmitting}>
          {(busy) => (
            <Button type="submit" disabled={busy || missingDefinition}>
              {busy ? "Saving…" : correcting ? "Save correction" : "Record observation"}
            </Button>
          )}
        </form.Subscribe>
        {correcting && (
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel correction
          </Button>
        )}
      </div>
    </form>
  );
}
