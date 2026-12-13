import { useForm } from "@tanstack/react-form";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useId } from "react";

import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";

import type { SeedStockUnit } from "../../modules/seeds/core/rules/seed-amount.ts";
import {
  recordSeedCross,
  recordSeedHarvest,
} from "../../modules/seeds/presentation/seeds-harvest.functions.ts";
import { SeedTrialError, useSeedTrialAction } from "./use-seed-trial-action.tsx";

interface Values {
  occurredOn: string;
  stockUnit: SeedStockUnit;
  amount: string;
  maternalLotId: string;
  paternalLotId: string;
}
export type SeedCreationResult = Awaited<ReturnType<typeof recordSeedHarvest>>;
export function SeedHarvestForm({
  sourceSowingId,
  maternalLotId = null,
  parentLots = [],
  onSaved,
  onCancel,
  onBusyChange,
}: {
  sourceSowingId?: string;
  maternalLotId?: string | null;
  parentLots?: { id: string; code: string }[];
  onSaved: (result: SeedCreationResult) => Promise<void>;
  onCancel: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const prefix = useId();
  const harvest = useServerFn(recordSeedHarvest);
  const cross = useServerFn(recordSeedCross);
  const isHarvest = sourceSowingId !== undefined;
  const action = useSeedTrialAction(async (values: Values, requestId: string) => {
    const common = {
      requestId,
      occurredOn: values.occurredOn,
      stockUnit: values.stockUnit,
      amount: values.amount.trim() === "" ? null : values.amount,
    };
    return sourceSowingId
      ? harvest({ data: { ...common, sourceSowingId } })
      : cross({
          data: {
            ...common,
            maternalLotId: values.maternalLotId || null,
            paternalLotId: values.paternalLotId || null,
          },
        });
  }, onSaved);
  const defaultValues: Values = {
    occurredOn: new Date().toISOString().slice(0, 10),
    stockUnit: "seeds",
    amount: "",
    maternalLotId: maternalLotId ?? "",
    paternalLotId: "",
  };
  const form = useForm({
    defaultValues,
    onSubmit: async ({ value }) => {
      await action.mutateAsync(value).catch(() => {});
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
      <p className="text-sm">
        A new lot and packet will be created. Parent stock stays unchanged.{" "}
        {isHarvest
          ? "The new lot inherits the sown lot's current genotype."
          : "The offspring genotype starts unassigned. Either parent can be unknown; selfing can name the same lot twice."}
      </p>
      {!isHarvest && (
        <div className="grid gap-4 sm:grid-cols-2">
          {(["maternalLotId", "paternalLotId"] as const).map((name) => (
            <form.Field key={name} name={name}>
              {(field) => (
                <div className="space-y-2">
                  <Label htmlFor={`${prefix}-${name}`}>
                    {name === "maternalLotId" ? "Maternal parent" : "Paternal parent"}
                  </Label>
                  <select
                    id={`${prefix}-${name}`}
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                    value={field.state.value}
                    onChange={(event) => field.handleChange(event.target.value)}
                    disabled={busy}
                  >
                    <option value="">Unknown</option>
                    {parentLots.map((lot) => (
                      <option key={lot.id} value={lot.id}>
                        {lot.code}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </form.Field>
          ))}
        </div>
      )}
      <form.Field name="occurredOn">
        {(field) => (
          <div className="space-y-2">
            <Label htmlFor={`${prefix}-date`}>
              {isHarvest ? "Harvest date (UTC)" : "Cross date (UTC)"}
            </Label>
            <Input
              id={`${prefix}-date`}
              type="date"
              required
              value={field.state.value}
              disabled={busy}
              onChange={(event) => field.handleChange(event.target.value)}
            />
          </div>
        )}
      </form.Field>
      <form.Field name="stockUnit">
        {(field) => (
          <div className="space-y-2">
            <Label htmlFor={`${prefix}-unit`}>New packet unit</Label>
            <select
              id={`${prefix}-unit`}
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={field.state.value}
              disabled={busy}
              onChange={(event) =>
                field.handleChange(event.target.value === "grams" ? "grams" : "seeds")
              }
            >
              <option value="seeds">Seeds (whole numbers)</option>
              <option value="grams">Grams</option>
            </select>
          </div>
        )}
      </form.Field>
      <form.Field name="amount">
        {(field) => (
          <div className="space-y-2">
            <Label htmlFor={`${prefix}-amount`}>Amount (optional)</Label>
            <Input
              id={`${prefix}-amount`}
              inputMode="decimal"
              placeholder="Unknown until counted"
              value={field.state.value}
              disabled={busy}
              onChange={(event) => field.handleChange(event.target.value)}
            />
            <p className="text-sm text-muted-foreground">
              Leave blank for unknown stock. Zero establishes a counted, empty packet. Grams allow
              three decimal places; seeds must be whole numbers.
            </p>
          </div>
        )}
      </form.Field>
      <SeedTrialError error={action.error} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? "Recording…" : isHarvest ? "Record harvest" : "Record cross"}
        </Button>
      </div>
    </form>
  );
}
