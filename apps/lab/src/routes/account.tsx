import { createFileRoute, redirect, useRouter } from "@tanstack/react-router";
import { useState } from "react";

import { Label } from "@repo/ui/components/label";

import { SignInConnections } from "../components/account/sign-in-connections.tsx";
import { PublicLayout } from "../components/public-layout.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card.tsx";
import { Textarea } from "../components/ui/textarea.tsx";
import { authClient } from "../modules/identity/presentation/auth-client.ts";
import { getSession } from "../modules/identity/presentation/auth.functions.ts";
import {
  downloadPersonalData,
  getAccountPrivacy,
  requestPrivacy,
} from "../modules/privacy/presentation/privacy.functions.ts";

export const Route = createFileRoute("/account")({
  beforeLoad: async () => {
    const session = await getSession();
    if (!session)
      throw redirect({
        to: "/login",
        search: { redirect: "/account", error: "" },
      });
    return { session };
  },
  loader: () => getAccountPrivacy(),
  head: () => ({
    meta: [{ title: "Your account and data | openJII Lab" }],
  }),
  component: Account,
});
function Account() {
  const data = Route.useLoaderData();
  const { session } = Route.useRouteContext();
  const router = useRouter();
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function run(work: () => Promise<void>) {
    setPending(true);
    setError("");
    setMessage("");
    try {
      await work();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not complete this action");
    } finally {
      setPending(false);
    }
  }
  return (
    <PublicLayout>
      <main className="mx-auto max-w-2xl space-y-6 px-4 py-12">
        <h1 className="text-3xl font-semibold">Your account and data</h1>
        <p>{session.user.email}</p>
        <p>
          Your account rights are available while access is pending or removed, and before you
          accept updated terms.
        </p>

        <SignInConnections userId={session.user.id} eligible={!session.needsTerms} />
        <Card>
          <CardHeader>
            <CardTitle>Download my data</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p>
              The JSON download includes your account, linked contacts, requests, custody, proposal
              answers, sites, lines, your authored messages, notification preferences, your
              recipient details, request reference snapshots and filtered audit payloads. Other
              authors' thread bodies and team notes need human review to protect other people. Large
              downloads also need a reviewed copy. Ask the{" "}
              <a className="underline" href="/legal/privacy">
                privacy contact
              </a>{" "}
              for a reviewed copy, corrections or records that are not linked to your account.
            </p>
            <Button
              disabled={pending}
              onClick={() =>
                run(async () => {
                  const value = await downloadPersonalData();
                  const url = URL.createObjectURL(
                    new Blob([JSON.stringify(value, null, 2)], {
                      type: "application/json",
                    }),
                  );
                  const anchor = document.createElement("a");
                  anchor.href = url;
                  anchor.download = "openjii-equipment-my-data.json";
                  anchor.click();
                  URL.revokeObjectURL(url);
                  setMessage("Your download is ready. Store it somewhere private.");
                })
              }
            >
              Download my data
            </Button>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Account closure and erasure</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p>
              Closure stops sign-in and removes saved login credentials. Erasure also asks us to
              remove personal details from records. Equipment history keeps its links under a
              pseudonym. An administrator reviews each request and must explain any justified
              retention with a review date. Requesting deletion leaves your account and sessions in
              place until approval. Approved erasure runs separately through the reviewed operator
              process.
            </p>
            {data.conflictingContactLinks > 0 && (
              <p>
                A linked contact has conflicting identity details. JII must review the link before
                approving erasure.
              </p>
            )}
            {data.activeCustody > 0 && (
              <p className="rounded-lg border p-3">
                You hold {data.activeCustody} active allocation
                {data.activeCustody === 1 ? "" : "s"}. Return the equipment before account closure
                or reviewed erasure can finish. You can still record a request for human review,
                download data or use the{" "}
                <a className="underline" href="/legal/privacy">
                  privacy rights contact
                </a>
                .
              </p>
            )}
            <Label htmlFor="privacy-note">Note for the reviewer, optional</Label>
            <Textarea
              id="privacy-note"
              value={note}
              maxLength={2000}
              onChange={(e) => setNote(e.target.value)}
            />
            <div className="flex flex-wrap gap-3">
              {(["closure", "erasure"] as const).map((kind) => (
                <Button
                  key={kind}
                  variant="outline"
                  disabled={
                    pending || data.cases.some((r) => r.kind === kind && r.status !== "completed")
                  }
                  onClick={() =>
                    run(async () => {
                      const request = await requestPrivacy({
                        data: { kind, note },
                      });
                      setNote("");
                      await router.invalidate();
                      setMessage(
                        request.status === "blocked"
                          ? "Your request is recorded for human review. Return the equipment before closure or erasure can finish. The privacy rights contact remains available."
                          : "Your request is pending review. JII will contact you about the decision.",
                      );
                    })
                  }
                >
                  {kind === "closure" ? "Request account closure" : "Request account deletion"}
                </Button>
              ))}
            </div>
            {data.cases.map((r) => (
              <div key={r.id} className="rounded-lg border p-3 text-sm">
                <p>
                  {r.kind === "closure" ? "Account closure" : "Account deletion"}: {r.status}
                </p>
                <p>Requested {new Date(r.requestedAt).toISOString().slice(0, 10)} UTC</p>
                {r.decisionReason && <p>Decision: {r.decisionReason}</p>}
                {r.reviewAt && (
                  <p>Review due {new Date(r.reviewAt).toISOString().slice(0, 10)} UTC</p>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        {message && <output className="block">{message}</output>}
        <div className="flex flex-wrap gap-4">
          <a className="underline" href={session.needsTerms ? "/terms" : "/dashboard"}>
            {session.needsTerms ? "Read the current terms" : "Back to the register"}
          </a>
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
      </main>
    </PublicLayout>
  );
}
