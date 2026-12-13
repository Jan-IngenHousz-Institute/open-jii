import { useForm } from "@tanstack/react-form";
import { useServerFn } from "@tanstack/react-start";
import { useId } from "react";

import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";

import type { SeedSowingDraftInput } from "../../modules/seeds/core/models/trials.ts";
import type {
  SeedSowingPacket,
  SeedTrialDetail,
} from "../../modules/seeds/presentation/seeds-trials-query.ts";
import { saveSeedSowingDraft } from "../../modules/seeds/presentation/seeds-trials.functions.ts";
import { SeedTrialError, useSeedTrialAction } from "./use-seed-trial-action.tsx";
export function SeedSowingDraftForm({
  trial,
  packets,
  draft,
  onSaved,
}: {
  trial: SeedTrialDetail;
  packets: SeedSowingPacket[];
  draft?: SeedTrialDetail["drafts"][number];
  onSaved: () => Promise<void>;
}) {
  const save = useServerFn(saveSeedSowingDraft);
  const prefix = useId();
  const plot = trial.plots.find((p) => p.id === draft?.plotId);
  const mutation = useSeedTrialAction(
    async (data: Omit<SeedSowingDraftInput, "requestId">, requestId) =>
      save({ data: { ...data, requestId } }),
    onSaved,
  );
  const form = useForm({
    defaultValues: {
      identifier: plot?.identifier ?? "",
      replicate: plot?.replicate ?? "",
      packetId: draft?.packetId ?? "",
      amount: draft?.amount ?? "",
      sownOn: draft?.sownOn ?? new Date().toISOString().slice(0, 10),
    },
    onSubmit: async ({ value }) => {
      const selected = packets.find((p) => p.id === value.packetId);
      if (!selected || (selected.stockUnit !== "grams" && selected.stockUnit !== "seeds")) return;
      await mutation
        .mutateAsync({
          ...value,
          trialId: trial.id,
          draftId: draft?.id ?? null,
          version: draft?.version ?? null,
          unit: selected.stockUnit,
        })
        .catch(() => {});
    },
  });
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <p className="text-sm text-muted-foreground">
        Drafts do not withdraw or reserve seed. Plot labels and replicates keep spaces, case and
        leading zeros.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        {(
          [
            ["identifier", "Plot label"],
            ["replicate", "Replicate"],
          ] as const
        ).map(([name, label]) => (
          <form.Field key={name} name={name}>
            {(field) => (
              <div className="space-y-2">
                <Label htmlFor={`${prefix}-${name}`}>{label}</Label>
                <Input
                  id={`${prefix}-${name}`}
                  value={field.state.value}
                  required={name === "identifier"}
                  maxLength={200}
                  readOnly={!!draft}
                  className="font-mono whitespace-pre"
                  onChange={(e) => field.handleChange(e.target.value)}
                />
              </div>
            )}
          </form.Field>
        ))}
      </div>
      <form.Field name="packetId">
        {(field) => (
          <div className="space-y-2">
            <Label htmlFor={`${prefix}-packet`}>Packet</Label>
            <select
              id={`${prefix}-packet`}
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              required
              value={field.state.value}
              onChange={(e) => field.handleChange(e.target.value)}
            >
              <option value="">Choose a packet</option>
              {packets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} · {p.lotCode} ·{" "}
                  {p.balance === null ? "unknown amount" : `${p.balance} ${p.stockUnit}`}
                </option>
              ))}
            </select>
          </div>
        )}
      </form.Field>
      <form.Field name="amount">
        {(field) => (
          <div className="space-y-2">
            <form.Subscribe selector={(state) => state.values.packetId}>
              {(packetId) => (
                <Label htmlFor={`${prefix}-amount`}>
                  Amount ({packets.find((p) => p.id === packetId)?.stockUnit ?? "packet unit"})
                </Label>
              )}
            </form.Subscribe>
            <Input
              id={`${prefix}-amount`}
              inputMode="decimal"
              value={field.state.value}
              required
              maxLength={21}
              onChange={(e) => field.handleChange(e.target.value)}
            />
            <p className="text-sm text-muted-foreground">
              Whole seeds, or grams with at most three decimal places.
            </p>
          </div>
        )}
      </form.Field>
      <form.Field name="sownOn">
        {(field) => (
          <div className="space-y-2">
            <Label htmlFor={`${prefix}-date`}>Sowing date (UTC)</Label>
            <Input
              id={`${prefix}-date`}
              type="date"
              value={field.state.value}
              required
              onChange={(e) => field.handleChange(e.target.value)}
            />
          </div>
        )}
      </form.Field>
      <SeedTrialError error={mutation.error} />
      <Button type="submit" isLoading={mutation.isPending} disabled={!packets.length}>
        Save draft
      </Button>
    </form>
  );
}
