import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Checkbox } from "@repo/ui/components/checkbox";

import {
  getEmailPreference,
  updateEmailPreference,
} from "../modules/notifications/presentation/notifications.functions.ts";
export function EmailPreference() {
  const client = useQueryClient();
  const preference = useQuery({
    queryKey: ["email-preference"],
    queryFn: () => getEmailPreference(),
  });
  const mutation = useMutation({
    mutationFn: (enabled: boolean) => updateEmailPreference({ data: { enabled } }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["email-preference"] }),
  });
  return (
    <div className="space-y-1">
      <label htmlFor="request-email-preference" className="flex items-center gap-2 text-sm">
        <Checkbox
          id="request-email-preference"
          aria-label="Email me when my equipment requests change"
          checked={preference.data ?? false}
          disabled={preference.isPending || preference.isError || mutation.isPending}
          onCheckedChange={(checked) => mutation.mutate(checked === true)}
        />
        Email me when my equipment requests change
      </label>
      <p className="text-xs text-muted-foreground">
        Also applies to proposal updates and draft reminders. Team alerts stay on.
      </p>
      {(mutation.error || preference.error) && (
        <p role="alert" className="text-sm text-destructive">
          Could not save or load your email preference. Try again.
        </p>
      )}
    </div>
  );
}
