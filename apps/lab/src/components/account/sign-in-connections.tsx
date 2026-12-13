import { useQuery } from "@tanstack/react-query";
import { Link, useRouter } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "@repo/ui/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@repo/ui/components/card";

import { getAccountConnections } from "../../modules/identity/presentation/account-connections.functions.ts";
import { authClient } from "../../modules/identity/presentation/auth-client.ts";

interface Preview {
  challenge: string;
  expiresAt: string;
  name: string;
  email: string;
}
export function SignInConnections({ userId, eligible }: { userId: string; eligible: boolean }) {
  const router = useRouter();
  const status = useQuery({
    queryKey: ["account-connections", userId],
    queryFn: () => getAccountConnections(),
    enabled: eligible,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [completed, setCompleted] = useState(false);
  async function run(confirm: boolean) {
    setBusy(true);
    setError("");
    try {
      if (confirm) {
        if (!preview || Date.parse(preview.expiresAt) <= Date.now())
          throw new Error("Confirmation expired. Check the openJII account again.");
        const result = await authClient.$fetch<{ connected: boolean }>("/connect/openjii/confirm", {
          method: "POST",
          body: { challenge: preview.challenge },
        });
        if (result.error)
          throw new Error(
            result.error.message ||
              "Could not connect openJII. Check your sign-in methods before retrying.",
          );
        setPreview(null);
        setCompleted(true);
        await status.refetch();
        await router.invalidate();
      } else {
        const result = await authClient.$fetch<Preview>("/connect/openjii/prepare", {
          method: "POST",
          body: {},
        });
        if (result.error)
          throw new Error(result.error.message || "Could not check the openJII account");
        if (!result.data) throw new Error("Could not check the openJII account");
        setPreview(result.data);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not connect openJII");
      if (confirm) setPreview(null);
    } finally {
      setBusy(false);
    }
  }
  // Pending/removed users still retain the account privacy controls below this card.
  if (!eligible || status.data?.available === false) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Sign-in methods</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {status.isPending ? (
          <p>Checking sign-in methods…</p>
        ) : status.isError ? (
          <p>Sign-in methods are unavailable. Reload to retry.</p>
        ) : (
          <>
            <p>
              {status.data.github && status.data.openjii
                ? "GitHub and openJII are connected."
                : status.data.github
                  ? "GitHub is connected."
                  : "openJII is connected."}
            </p>
            {completed && (
              <output className="block">openJII was connected to your existing Lab account.</output>
            )}
            {!status.data.enabled && <p>openJII sign-in is currently disabled.</p>}
            {status.data.enabled && status.data.github && !status.data.openjii && (
              <>
                {preview ? (
                  <div className="space-y-3 rounded-md border p-4">
                    <h3 className="font-semibold">Connect this openJII account?</h3>
                    <p>
                      {preview.name}
                      <br />
                      {preview.email}
                    </p>
                    <p>
                      Your Lab history, role and approval will stay with this account. GitHub
                      sign-in will keep working.
                    </p>
                    <div className="flex flex-wrap gap-3">
                      <Button disabled={busy} onClick={() => void run(true)}>
                        {busy ? "Connecting…" : "Confirm connection"}
                      </Button>
                      <Button variant="outline" disabled={busy} onClick={() => setPreview(null)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <p>
                      Connect the openJII account signed in to this browser. Check the displayed
                      identity before confirming.
                    </p>
                    <Button disabled={busy} onClick={() => void run(false)}>
                      {busy ? "Checking…" : "Connect openJII"}
                    </Button>
                  </>
                )}
                <p className="text-sm text-muted-foreground">
                  If needed,{" "}
                  <a className="underline" href={status.data.loginUrl ?? undefined}>
                    sign in to openJII
                  </a>
                  , then return to this page and choose Connect openJII. Returning does not connect
                  accounts automatically.
                </p>
              </>
            )}
            {status.data.github && status.data.openjii && (
              <div className="space-y-3">
                <p>
                  You can use either sign-in method with the same Lab account. An administrator can
                  remove GitHub sign-in.
                </p>
                {status.data.seedOrganizationMode && (
                  <Button asChild>
                    <Link to="/seeds">Open Seeds</Link>
                  </Button>
                )}
              </div>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
