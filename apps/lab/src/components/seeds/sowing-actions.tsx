import { useForm } from "@tanstack/react-form";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";

import { Button } from "@repo/ui/components/button";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@repo/ui/components/dialog";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";

import type { SeedTrialDetail } from "../../modules/seeds/presentation/seeds-trials-query.ts";
import {
  cancelSeedSowing,
  confirmSeedSowings,
  removeSeedSowingDraft,
} from "../../modules/seeds/presentation/seeds-trials.functions.ts";
import { LabDialogContent } from "../dialog-focus.tsx";
import { SeedTrialError, useSeedTrialAction } from "./use-seed-trial-action.tsx";
export type SowingDraftRow = SeedTrialDetail["drafts"][number] & {
  identifier: string;
  replicate: string;
  packetLabel: string;
};
export function ConfirmSeedSowings({
  trialId,
  drafts,
  onChanged,
}: {
  trialId: string;
  drafts: SowingDraftRow[];
  onChanged: () => Promise<void>;
}) {
  const confirm = useServerFn(confirmSeedSowings);
  const [review, setReview] = useState<SowingDraftRow[] | null>(null);
  const mutation = useSeedTrialAction(
    async (data: { trialId: string; drafts: { draftId: string; version: string }[] }, requestId) =>
      confirm({ data: { ...data, requestId } }),
    async () => {
      await onChanged();
      setReview(null);
    },
  );
  return (
    <>
      <Button
        disabled={!drafts.length || drafts.length > 200}
        onClick={() => setReview([...drafts])}
      >
        Review {drafts.length || "selected"} sowings
      </Button>
      <Dialog
        open={review !== null}
        onOpenChange={(open) => {
          if (!open && !mutation.isPending) setReview(null);
        }}
      >
        <LabDialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Confirm {review?.length} sowings</DialogTitle>
            <DialogDescription>
              Every sowing and withdrawal succeeds together. If one packet has insufficient or
              unknown stock, none are confirmed.
            </DialogDescription>
          </DialogHeader>
          <ul className="space-y-3">
            {review?.map((draft) => (
              <li key={draft.id} className="rounded-md border p-3 text-sm">
                <span className="font-mono whitespace-pre-wrap">{draft.identifier}</span> ·{" "}
                {draft.packetLabel}
                <br />
                {draft.amount} {draft.stockUnit} · {draft.sownOn} (UTC)
              </li>
            ))}
          </ul>
          <SeedTrialError error={mutation.error} />
          <Button
            isLoading={mutation.isPending}
            onClick={() => {
              if (review)
                void mutation
                  .mutateAsync({
                    trialId,
                    drafts: review.map((d) => ({
                      draftId: d.id,
                      version: d.version,
                    })),
                  })
                  .catch(() => {});
            }}
          >
            Confirm and withdraw seed
          </Button>
        </LabDialogContent>
      </Dialog>
    </>
  );
}
export function RemoveSeedDraft({
  trialId,
  draft,
  onChanged,
}: {
  trialId: string;
  draft: SowingDraftRow;
  onChanged: () => Promise<void>;
}) {
  const remove = useServerFn(removeSeedSowingDraft);
  const mutation = useSeedTrialAction(
    async (data: { trialId: string; draftId: string; version: string }, requestId) =>
      remove({ data: { ...data, requestId } }),
    onChanged,
  );
  return (
    <div>
      <Button
        size="sm"
        variant="ghost"
        disabled={mutation.isPending}
        onClick={() => {
          void mutation
            .mutateAsync({ trialId, draftId: draft.id, version: draft.version })
            .catch(() => {});
        }}
      >
        Remove draft
      </Button>
      <SeedTrialError error={mutation.error} />
    </div>
  );
}
export function CancelSeedSowing({
  sowing,
  identifier,
  onChanged,
}: {
  sowing: SeedTrialDetail["sowings"][number]["sowing"];
  identifier: string;
  onChanged: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        Cancel sowing
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <LabDialogContent>
          <DialogHeader>
            <DialogTitle>Cancel sowing</DialogTitle>
            <DialogDescription>
              Plot <span className="font-mono whitespace-pre-wrap">{identifier}</span> used{" "}
              {sowing.amount} {sowing.stockUnit}. The sowing stays in its history.
            </DialogDescription>
          </DialogHeader>
          <CancelForm
            key={sowing.id}
            sowing={sowing}
            onSaved={async () => {
              await onChanged();
              setOpen(false);
            }}
          />
        </LabDialogContent>
      </Dialog>
    </>
  );
}
function CancelForm({
  sowing,
  onSaved,
}: {
  sowing: SeedTrialDetail["sowings"][number]["sowing"];
  onSaved: () => Promise<void>;
}) {
  const cancel = useServerFn(cancelSeedSowing);
  const prefix = useId();
  const mutation = useSeedTrialAction(
    async (data: { sowingId: string; returnedAmount: string; reason: string }, requestId) =>
      cancel({ data: { ...data, requestId } }),
    onSaved,
  );
  const form = useForm({
    defaultValues: { returned: "", amount: "", reason: "" },
    onSubmit: async ({ value }) => {
      if (!value.returned) return;
      await mutation
        .mutateAsync({
          sowingId: sowing.id,
          returnedAmount: value.returned === "yes" ? value.amount : "0",
          reason: value.reason,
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
      <form.Field name="returned">
        {(field) => (
          <div className="space-y-2">
            <Label htmlFor={`${prefix}-returned`}>Did seed go back into the original packet?</Label>
            <select
              id={`${prefix}-returned`}
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              required
              value={field.state.value}
              onChange={(e) => field.handleChange(e.target.value)}
            >
              <option value="">Choose an answer</option>
              <option value="no">No — return nothing</option>
              <option value="yes">Yes — record the amount returned</option>
            </select>
          </div>
        )}
      </form.Field>
      <form.Subscribe selector={(state) => state.values.returned}>
        {(returned) =>
          returned === "yes" ? (
            <form.Field name="amount">
              {(field) => (
                <div className="space-y-2">
                  <Label htmlFor={`${prefix}-amount`}>Amount returned ({sowing.stockUnit})</Label>
                  <Input
                    id={`${prefix}-amount`}
                    required
                    inputMode="decimal"
                    maxLength={21}
                    value={field.state.value}
                    onChange={(e) => field.handleChange(e.target.value)}
                  />
                  <p className="text-sm text-muted-foreground">
                    Only this amount goes back into the original packet. It cannot exceed{" "}
                    {sowing.amount} {sowing.stockUnit}.
                  </p>
                </div>
              )}
            </form.Field>
          ) : (
            <p className="text-sm text-muted-foreground">No seed will be added back to stock.</p>
          )
        }
      </form.Subscribe>
      <form.Field name="reason">
        {(field) => (
          <div className="space-y-2">
            <Label htmlFor={`${prefix}-reason`}>Reason</Label>
            <Input
              id={`${prefix}-reason`}
              required
              maxLength={2000}
              value={field.state.value}
              onChange={(e) => field.handleChange(e.target.value)}
            />
          </div>
        )}
      </form.Field>
      <SeedTrialError error={mutation.error} />
      <Button type="submit" isLoading={mutation.isPending}>
        Cancel sowing and record return
      </Button>
    </form>
  );
}
