import { useForm } from "@tanstack/react-form";
import { useServerFn } from "@tanstack/react-start";
import { useId } from "react";

import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";

import type { SeedTrialDetail } from "../../modules/seeds/presentation/seeds-trials-query.ts";
import {
  createSeedTrial,
  updateSeedTrial,
} from "../../modules/seeds/presentation/seeds-trials.functions.ts";
import { SeedTrialError, useSeedTrialAction } from "./use-seed-trial-action.tsx";
export function SeedTrialForm({
  trial,
  onSaved,
}: {
  trial?: SeedTrialDetail;
  onSaved: (result: { trialId: string }) => Promise<void>;
}) {
  const create = useServerFn(createSeedTrial);
  const update = useServerFn(updateSeedTrial);
  const prefix = useId();
  const mutation = useSeedTrialAction(
    async (
      data: {
        name: string;
        season: string;
        site: string;
        experimentReference: string | null;
      },
      requestId,
    ) =>
      trial
        ? update({ data: { ...data, requestId, trialId: trial.id } })
        : create({ data: { ...data, requestId } }),
    onSaved,
  );
  const form = useForm({
    defaultValues: {
      name: trial?.name ?? "",
      season: trial?.season ?? "",
      site: trial?.site ?? "",
      experimentReference: trial?.experimentReference ?? "",
    },
    onSubmit: async ({ value }) => {
      await mutation
        .mutateAsync({
          ...value,
          experimentReference: value.experimentReference.trim() || null,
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
      {(
        [
          ["name", "Trial name"],
          ["season", "Season"],
          ["site", "Site"],
          ["experimentReference", "openJII experiment reference (optional)"],
        ] as const
      ).map(([name, label]) => (
        <form.Field key={name} name={name}>
          {(field) => (
            <div className="space-y-2">
              <Label htmlFor={`${prefix}-${name}`}>{label}</Label>
              <Input
                id={`${prefix}-${name}`}
                value={field.state.value}
                required={name !== "experimentReference"}
                maxLength={name === "experimentReference" ? 500 : 200}
                onChange={(e) => field.handleChange(e.target.value)}
                onBlur={field.handleBlur}
              />
            </div>
          )}
        </form.Field>
      ))}
      <p className="text-sm text-muted-foreground">
        The experiment reference is saved as entered. Its existence and access are not checked here.
      </p>
      <SeedTrialError error={mutation.error} />
      <Button type="submit" isLoading={mutation.isPending}>
        {trial ? "Save trial details" : "Create trial"}
      </Button>
    </form>
  );
}
