import { useForm } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useId, useState } from "react";
import type { z } from "zod";

import { Button } from "@repo/ui/components/button";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@repo/ui/components/dialog";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";
import { Textarea } from "@repo/ui/components/textarea";

import { assignSeedCrossGenotypeInput } from "../../modules/seeds/core/models/genotype-assignment.ts";
import {
  assignSeedCrossGenotype,
  getSeedCrossGenotypeOptions,
} from "../../modules/seeds/presentation/seeds-genotype-assignment.functions.ts";
import { seedPageRead } from "../../modules/seeds/presentation/seeds-query.ts";
import type { SeedQueryScope } from "../../modules/seeds/presentation/seeds-query.ts";
import { LabDialogContent } from "../dialog-focus.tsx";
import { SeedTrialError, useSeedTrialAction } from "./use-seed-trial-action.tsx";

export function SeedGenotypeAssignment({
  lotId,
  queryScope,
  onChanged,
}: {
  lotId: string;
  queryScope: SeedQueryScope;
  onChanged: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const options = useQuery({
    queryKey: [...queryScope, "cross-genotype-options", lotId],
    queryFn: () => seedPageRead(() => getSeedCrossGenotypeOptions({ data: { lotId } })),
    enabled: open,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  return (
    <>
      <Button variant="outline" className="mt-3" onClick={() => setOpen(true)}>
        Assign genotype
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!busy) setOpen(next);
        }}
      >
        <LabDialogContent>
          <DialogHeader>
            <DialogTitle>Assign genotype</DialogTitle>
            <DialogDescription>
              Choose a genotype for this cross offspring lot. This assignment is permanent.
            </DialogDescription>
          </DialogHeader>
          {open &&
            (options.isPending ? (
              <output>Loading genotypes…</output>
            ) : options.isError ? (
              <div className="space-y-3">
                <SeedTrialError error={options.error} />
                <Button variant="outline" onClick={() => void options.refetch()}>
                  Retry loading
                </Button>
              </div>
            ) : !options.data.canAssignGenotype ? (
              <p role="alert">
                This lot can no longer receive a genotype. Close this dialog and refresh the lot.
              </p>
            ) : (
              <SeedGenotypeAssignmentForm
                lotId={lotId}
                genotypes={options.data.genotypes}
                onBusyChange={setBusy}
                onCancel={() => setOpen(false)}
                onSaved={async () => {
                  await onChanged();
                  setBusy(false);
                  setOpen(false);
                }}
              />
            ))}
        </LabDialogContent>
      </Dialog>
    </>
  );
}
const payloadSchema = assignSeedCrossGenotypeInput.omit({ requestId: true });
type Payload = z.infer<typeof payloadSchema>;
interface Values {
  kind: "existing" | "new";
  genotypeId: string;
  name: string;
  aliases: string;
  sourceReference: string;
}
export function SeedGenotypeAssignmentForm({
  lotId,
  genotypes,
  onSaved,
  onCancel,
  onBusyChange,
}: {
  lotId: string;
  genotypes: { id: string; code: string; name: string }[];
  onSaved: () => Promise<void>;
  onCancel: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const prefix = useId();
  const assign = useServerFn(assignSeedCrossGenotype);
  const [validationError, setValidationError] = useState<Error | null>(null);
  const action = useSeedTrialAction(
    (payload: Payload, requestId: string) => assign({ data: { ...payload, requestId } }),
    onSaved,
  );
  const defaultValues: Values = {
    kind: genotypes.length ? "existing" : "new",
    genotypeId: "",
    name: "",
    aliases: "",
    sourceReference: "",
  };
  const form = useForm({
    defaultValues,
    onSubmit: async ({ value }) => {
      setValidationError(null);
      const parsed = payloadSchema.safeParse({
        lotId,
        selection:
          value.kind === "existing"
            ? { kind: "existing", genotypeId: value.genotypeId }
            : {
                kind: "new",
                genotype: {
                  name: value.name,
                  aliases: value.aliases
                    .split("\n")
                    .map((alias) => alias.trim())
                    .filter(Boolean),
                  sourceReference: value.sourceReference,
                },
              },
      });
      if (!parsed.success) {
        setValidationError(new Error(parsed.error.issues.map((issue) => issue.message).join("; ")));
        return;
      }
      await action.mutateAsync(parsed.data).catch(() => {});
    },
  });
  const busy = action.isPending;
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <form.Field name="kind">
        {(field) => (
          <div className="space-y-2">
            <Label htmlFor={`${prefix}-kind`}>Genotype source</Label>
            <select
              id={`${prefix}-kind`}
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={field.state.value}
              disabled={busy}
              onChange={(event) =>
                field.handleChange(event.target.value === "new" ? "new" : "existing")
              }
            >
              <option value="existing" disabled={!genotypes.length}>
                Choose existing genotype
              </option>
              <option value="new">Register a new genotype</option>
            </select>
          </div>
        )}
      </form.Field>
      <form.Subscribe selector={(state) => state.values.kind}>
        {(kind) =>
          kind === "existing" ? (
            <form.Field name="genotypeId">
              {(field) => (
                <div className="space-y-2">
                  <Label htmlFor={`${prefix}-genotype`}>Genotype</Label>
                  <select
                    id={`${prefix}-genotype`}
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                    required
                    disabled={busy}
                    value={field.state.value}
                    onChange={(event) => field.handleChange(event.target.value)}
                  >
                    <option value="">Choose a genotype</option>
                    {genotypes.map((genotype) => (
                      <option key={genotype.id} value={genotype.id}>
                        {genotype.code} · {genotype.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </form.Field>
          ) : (
            <>
              <form.Field name="name">
                {(field) => (
                  <div className="space-y-2">
                    <Label htmlFor={`${prefix}-name`}>Genotype name</Label>
                    <Input
                      id={`${prefix}-name`}
                      required
                      maxLength={200}
                      disabled={busy}
                      value={field.state.value}
                      onChange={(event) => field.handleChange(event.target.value)}
                    />
                  </div>
                )}
              </form.Field>
              <form.Field name="aliases">
                {(field) => (
                  <div className="space-y-2">
                    <Label htmlFor={`${prefix}-aliases`}>Aliases, one per line (optional)</Label>
                    <Textarea
                      id={`${prefix}-aliases`}
                      disabled={busy}
                      value={field.state.value}
                      onChange={(event) => field.handleChange(event.target.value)}
                    />
                  </div>
                )}
              </form.Field>
              <form.Field name="sourceReference">
                {(field) => (
                  <div className="space-y-2">
                    <Label htmlFor={`${prefix}-source`}>Source reference (optional)</Label>
                    <Input
                      id={`${prefix}-source`}
                      maxLength={2000}
                      disabled={busy}
                      value={field.state.value}
                      onChange={(event) => field.handleChange(event.target.value)}
                    />
                  </div>
                )}
              </form.Field>
              <p className="text-sm text-muted-foreground">
                The new genotype and this assignment are saved together.
              </p>
            </>
          )
        }
      </form.Subscribe>
      <SeedTrialError error={validationError ?? action.error} />
      {action.isError && (
        <p className="text-sm text-muted-foreground">
          If the response was lost, retry with the same values to check the saved result.
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? "Assigning…" : "Assign genotype"}
        </Button>
      </div>
    </form>
  );
}
