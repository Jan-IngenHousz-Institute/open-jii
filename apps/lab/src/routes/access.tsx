import { useForm } from "@tanstack/react-form";
import { createFileRoute, Link, redirect, useRouter } from "@tanstack/react-router";
import { useState } from "react";

import { PublicLayout } from "../components/public-layout.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card.tsx";
import { Input } from "../components/ui/input.tsx";
import { Label } from "../components/ui/label.tsx";
import { Textarea } from "../components/ui/textarea.tsx";
import { assetFilters } from "../modules/equipment/core/models/workflow.ts";
import {
  getOwnAccessRequest,
  requestAccess,
} from "../modules/identity/presentation/access.functions.ts";
import { authClient } from "../modules/identity/presentation/auth-client.ts";
import {
  getOpenProposalsAvailability,
  getSession,
} from "../modules/identity/presentation/auth.functions.ts";

export const Route = createFileRoute("/access")({
  beforeLoad: async () => {
    const session = await getSession();
    if (!session)
      throw redirect({
        to: "/login",
        search: { redirect: "/access", error: "" },
      });
    if (session?.needsTerms) throw redirect({ to: "/terms" });
    if (session.user.accessStatus === "approved")
      throw redirect({ to: "/assets", search: assetFilters.parse({}) });
    return { session, proposalsEnabled: await getOpenProposalsAvailability() };
  },
  loader: () => getOwnAccessRequest(),
  head: () => ({ meta: [{ title: "Request access | openJII Lab" }] }),
  component: Access,
});
function Access() {
  const { session, proposalsEnabled } = Route.useRouteContext();
  const request = Route.useLoaderData();
  const router = useRouter();
  const [error, setError] = useState("");
  const form = useForm({
    defaultValues: { name: session.user.name, organisation: "", reason: "" },
    onSubmit: async ({ value }) => {
      try {
        await requestAccess({ data: value });
        await router.invalidate();
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "Could not submit your request");
      }
    },
  });
  const status = session.user.accessStatus;
  const closed = status === "rejected" || status === "revoked";
  return (
    <PublicLayout>
      <main className="mx-auto max-w-xl px-4 py-16">
        <Card>
          <CardHeader>
            <CardTitle>
              <h1>
                {status === "rejected"
                  ? "Access request declined"
                  : status === "revoked"
                    ? "Register access removed"
                    : request
                      ? "Your request is awaiting review"
                      : "Request access"}
              </h1>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-6">
            {proposalsEnabled && (
              <Button asChild>
                <Link to="/proposals">My deployment proposals</Link>
              </Button>
            )}
            <p>
              {closed
                ? "Your account cannot open the register. Contact an Equipment administrator if you think this decision needs another look."
                : request
                  ? "An administrator will review your request. You can check this page later for a decision."
                  : proposalsEnabled
                    ? "You can propose a deployment now, without approval. The register, with its people, contacts and custody history, is shared with approved members. Request access only if you need it."
                    : "The register is shared with approved members. Tell us who you work with and why you need access."}
            </p>
            {closed && request?.decisionReason && (
              <p>
                <span className="font-medium">Reason: </span>
                {request.decisionReason}
              </p>
            )}
            {!closed && !request && (
              <form
                className="space-y-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  void form.handleSubmit();
                }}
              >
                <form.Field name="name">
                  {(field) => (
                    <div className="space-y-2">
                      <Label htmlFor="access-name">Name</Label>
                      <Input
                        id="access-name"
                        required
                        maxLength={200}
                        value={field.state.value}
                        onChange={(event) => field.handleChange(event.target.value)}
                      />
                    </div>
                  )}
                </form.Field>
                <form.Field name="organisation">
                  {(field) => (
                    <div className="space-y-2">
                      <Label htmlFor="access-organisation">Organisation</Label>
                      <Input
                        id="access-organisation"
                        required
                        maxLength={200}
                        value={field.state.value}
                        onChange={(event) => field.handleChange(event.target.value)}
                      />
                    </div>
                  )}
                </form.Field>
                <form.Field name="reason">
                  {(field) => (
                    <div className="space-y-2">
                      <Label htmlFor="access-reason">Why do you need access?</Label>
                      <Textarea
                        id="access-reason"
                        required
                        maxLength={2000}
                        value={field.state.value}
                        onChange={(event) => field.handleChange(event.target.value)}
                      />
                    </div>
                  )}
                </form.Field>
                <p className="text-sm text-muted-foreground">
                  Read the{" "}
                  <a className="underline" href="/legal/terms">
                    Terms of Service
                  </a>{" "}
                  before submitting. Approval gives access to the shared instrument register,
                  including contacts and custody history.
                </p>
                {error && (
                  <p role="alert" className="text-destructive">
                    {error}
                  </p>
                )}
                <form.Subscribe selector={(state) => state.isSubmitting}>
                  {(pending) => (
                    <Button type="submit" isLoading={pending}>
                      Submit request
                    </Button>
                  )}
                </form.Subscribe>
              </form>
            )}
            <a className="block underline" href="/account">
              Your account and data
            </a>
            <div className="flex gap-3">
              <Button variant="outline" onClick={() => router.invalidate()}>
                Check access
              </Button>
              <Button
                variant="ghost"
                onClick={async () => {
                  await authClient.signOut();
                  window.location.assign("/login");
                }}
              >
                Sign out
              </Button>
            </div>
          </CardContent>
        </Card>
      </main>
    </PublicLayout>
  );
}
