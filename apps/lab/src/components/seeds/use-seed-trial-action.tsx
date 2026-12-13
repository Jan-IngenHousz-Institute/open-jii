import { useMutation } from "@tanstack/react-query";
import { useRef } from "react";
// Retain a request UUID after a lost response or failed refresh. Editing the
// submitted payload starts a different command; a successful refresh clears it.
export function useSeedTrialAction<P, R>(
  action: (payload: P, requestId: string) => Promise<R>,
  onSaved: (result: R) => Promise<void>,
) {
  const prior = useRef<{ value: string; requestId: string } | null>(null);
  return useMutation({
    mutationFn: async (payload: P) => {
      const value = JSON.stringify(payload);
      if (!prior.current || prior.current.value !== value)
        prior.current = { value, requestId: crypto.randomUUID() };
      const result = await action(payload, prior.current.requestId);
      await onSaved(result);
      prior.current = null;
      return result;
    },
  });
}
export function SeedTrialError({ error }: { error: Error | null }) {
  return error ? (
    <p role="alert" className="text-sm text-destructive">
      {error.message}
    </p>
  ) : null;
}
