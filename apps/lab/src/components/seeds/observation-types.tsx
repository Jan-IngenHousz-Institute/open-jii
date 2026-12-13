import { useForm } from "@tanstack/react-form";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useRef, useState } from "react";

import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";

import {
  germinationDefinition,
  observationDefinition,
} from "../../modules/seeds/core/models/observation.ts";
import {
  getSeedObservationTypes,
  saveSeedObservationType,
} from "../../modules/seeds/presentation/seeds-observations.functions.ts";

type TypeRow = Awaited<ReturnType<typeof getSeedObservationTypes>>[number];
export function SeedObservationTypes({
  queryScope,
  onChanged,
  canEditTypes,
}: {
  queryScope: readonly ["seeds", string, string];
  onChanged: () => Promise<void>;
  canEditTypes: boolean;
}) {
  const client = useQueryClient();
  const read = useServerFn(getSeedObservationTypes);
  const types = useQuery({
    queryKey: [...queryScope, "observation-types"],
    queryFn: () => read(),
  });
  const scopeKey = JSON.stringify(queryScope);
  const [selection, setSelection] = useState<{
    key: string;
    row: TypeRow;
  } | null>(null);
  const editing = selection?.key === scopeKey ? selection.row : null;
  async function changed() {
    await client.invalidateQueries({ queryKey: queryScope });
    await onChanged();
    setSelection(null);
  }
  return (
    <main className="space-y-6">
      <div className="space-y-2">
        <h1>Observation types</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">
          Define the traits this collection records. A new definition version applies to future
          observations. Saved observations keep their original definition.
        </p>
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <section className="space-y-3" aria-label="Available observation types">
          <h2>Available types</h2>
          <article className="space-y-2 rounded-lg border p-4">
            <h3>Germination · provided</h3>
            <p className="text-sm">
              {germinationDefinition.unit} · tested and germinated counts · allowed range 0 to 100.
              The provided definition is fixed.
            </p>
          </article>
          {types.isPending && <output>Loading observation types…</output>}
          {types.error && (
            <p role="alert">Observation types could not be loaded. Refresh to retry.</p>
          )}
          {types.data
            ?.filter((type) => !type.builtinKey)
            .map((type) => (
              <article className="space-y-2 rounded-lg border p-4" key={type.typeId}>
                <h3>
                  {type.name} · version {type.version}
                </h3>
                <p className="text-sm">
                  {type.valueKind}
                  {type.unit ? ` · ${type.unit}` : ""}
                  {type.min !== null || type.max !== null
                    ? ` · range ${type.min ?? "no minimum"} to ${type.max ?? "no maximum"}`
                    : ""}
                </p>
                {canEditTypes && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setSelection({ key: scopeKey, row: type })}
                  >
                    Edit {type.name}
                  </Button>
                )}
              </article>
            ))}
        </section>
        {canEditTypes ? (
          <TypeForm
            key={`${scopeKey}-${editing?.id ?? "new"}`}
            editing={editing}
            onSaved={changed}
            onCancel={() => setSelection(null)}
          />
        ) : (
          <p className="text-sm text-muted-foreground">
            A collection administrator can create or change observation types.
          </p>
        )}
      </div>
    </main>
  );
}
function TypeForm({
  editing,
  onSaved,
  onCancel,
}: {
  editing: TypeRow | null;
  onSaved: () => Promise<void>;
  onCancel: () => void;
}) {
  const save = useServerFn(saveSeedObservationType);
  const request = useRef({ key: "", id: "" });
  const [error, setError] = useState("");
  const form = useForm({
    defaultValues: {
      name: editing?.name ?? "",
      valueKind: editing?.valueKind ?? "number",
      unit: editing?.unit ?? "",
      min: editing?.min ?? "",
      max: editing?.max ?? "",
    },
    onSubmit: async ({ value }) => {
      setError("");
      const numeric = value.valueKind === "number";
      const parsed = observationDefinition.safeParse({
        ...value,
        unit: numeric ? value.unit || null : null,
        min: numeric ? value.min || null : null,
        max: numeric ? value.max || null : null,
      });
      if (!parsed.success) {
        setError(parsed.error.issues.map((issue) => issue.message).join(". "));
        return;
      }
      try {
        const data = {
          definition: parsed.data,
          ...(editing ? { typeId: editing.typeId, expectedVersionId: editing.id } : {}),
        };
        const key = JSON.stringify(data);
        if (request.current.key !== key) request.current = { key, id: crypto.randomUUID() };
        await save({ data: { ...data, requestId: request.current.id } });
        await onSaved();
        form.reset();
        request.current = { key: "", id: "" };
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "Definition could not be saved");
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
      <h2>{editing ? `Edit ${editing.name}` : "Create an observation type"}</h2>
      <form.Field name="name">
        {(field) => (
          <div className="space-y-2">
            <Label htmlFor="observation-type-name">Name</Label>
            <Input
              id="observation-type-name"
              required
              maxLength={100}
              value={field.state.value}
              onChange={(event) => field.handleChange(event.target.value)}
            />
          </div>
        )}
      </form.Field>
      <form.Field name="valueKind">
        {(field) => (
          <div className="space-y-2">
            <Label htmlFor="observation-value-kind">Value type</Label>
            <select
              id="observation-value-kind"
              className="h-10 w-full rounded-md border border-input bg-background px-3"
              value={field.state.value}
              onChange={(event) =>
                field.handleChange(observationDefinition.shape.valueKind.parse(event.target.value))
              }
            >
              <option value="number">Number</option>
              <option value="text">Text</option>
              <option value="boolean">Boolean</option>
              <option value="date">Date</option>
            </select>
          </div>
        )}
      </form.Field>
      <form.Subscribe selector={(state) => state.values.valueKind}>
        {(kind) =>
          kind === "number" && (
            <div className="grid gap-4 sm:grid-cols-2">
              {(["unit", "min", "max"] as const).map((name) => (
                <form.Field key={name} name={name}>
                  {(field) => (
                    <div className="space-y-2">
                      <Label htmlFor={`observation-definition-${name}`}>
                        {name === "unit"
                          ? "Unit (optional)"
                          : name === "min"
                            ? "Minimum (optional)"
                            : "Maximum (optional)"}
                      </Label>
                      <Input
                        id={`observation-definition-${name}`}
                        maxLength={name === "unit" ? 40 : 32}
                        inputMode={name === "unit" ? "text" : "decimal"}
                        value={field.state.value}
                        onChange={(event) => field.handleChange(event.target.value)}
                      />
                    </div>
                  )}
                </form.Field>
              ))}
            </div>
          )
        }
      </form.Subscribe>
      <p className="text-sm text-muted-foreground">
        Changing the unit or value type starts a separate filter group. No unit conversion is
        applied.
      </p>
      {editing && (
        <p className="text-sm">
          This creates version {editing.version + 1}. Earlier observations keep version{" "}
          {editing.version}.
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <form.Subscribe selector={(state) => state.isSubmitting}>
          {(busy) => (
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : editing ? "Save new version" : "Save new type"}
            </Button>
          )}
        </form.Subscribe>
        {editing && (
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel edit
          </Button>
        )}
      </div>
    </form>
  );
}
