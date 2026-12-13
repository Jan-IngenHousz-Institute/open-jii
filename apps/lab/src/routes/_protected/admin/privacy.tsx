import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "../../../components/ui/button.tsx";
import { Input } from "../../../components/ui/input.tsx";
import { Label } from "../../../components/ui/label.tsx";
import { Textarea } from "../../../components/ui/textarea.tsx";
import {
  getPrivacyQueue,
  reviewPrivacy,
} from "../../../modules/privacy/presentation/privacy.functions.ts";

export const Route = createFileRoute("/_protected/admin/privacy")({
  loader: () => getPrivacyQueue(),
  head: () => ({ meta: [{ title: "Privacy requests | openJII Lab" }] }),
  component: PrivacyQueue,
});
function PrivacyQueue() {
  const rows = Route.useLoaderData();
  return (
    <section className="space-y-6">
      <h1 className="text-2xl font-semibold">Privacy requests</h1>
      <p>
        Respond to each person without undue delay, generally within one month. Account closure
        stops access. Erasure needs a separate decision about what must be kept and why. Active
        custody blocks execution, but a person still needs a response about their rights.
      </p>
      <p>
        Before approving erasure, follow the private procedure with the service owner. Review linked
        contacts, free text, telemetry, exports and provider copies. The owner command performs the
        approved database redaction separately. Keep names and other unnecessary personal details
        out of decision reasons.
      </p>
      {rows.length === 0 && <p>No privacy requests.</p>}
      {rows.map((row) => (
        <Review key={row.request.id} row={row} />
      ))}
    </section>
  );
}
function Review({ row }: { row: Awaited<ReturnType<typeof getPrivacyQueue>>[number] }) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [reviewAt, setReviewAt] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const request = row.request;
  async function decide(decision: "close" | "approveErasure" | "retain") {
    setPending(true);
    setError("");
    try {
      if (!reviewed) throw new Error("Complete the privacy review first");
      await reviewPrivacy({
        data: {
          id: request.id,
          decision,
          reason,
          reviewed: true,
          reviewAt: reviewAt ? new Date(`${reviewAt}T00:00:00Z`).toISOString() : undefined,
        },
      });
      await router.invalidate();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save decision");
    } finally {
      setPending(false);
    }
  }
  return (
    <article className="space-y-4 rounded-xl border p-5">
      <h2 className="font-semibold">
        {row.name}: {request.kind === "closure" ? "account closure" : "erasure"}
      </h2>
      <p className="break-words">{row.email}</p>
      <p className="text-sm">
        Requested {new Date(request.requestedAt).toISOString().slice(0, 10)} UTC. Status:{" "}
        {request.status}. Active custody: {row.activeCustody}. Conflicting contact links:{" "}
        {row.conflictingContactLinks}.
      </p>
      {request.note && <p className="break-words whitespace-pre-wrap">{request.note}</p>}
      {request.decisionReason && <p>Decision: {request.decisionReason}</p>}
      {request.reviewAt && (
        <p>Review due {new Date(request.reviewAt).toISOString().slice(0, 10)} UTC</p>
      )}
      {request.status === "approved" && (
        <p>
          Awaiting the offline owner erasure job. Case reference:{" "}
          <code className="break-all">{request.id}</code>
        </p>
      )}
      {request.status !== "completed" && (
        <>
          <Label htmlFor={`reason-${request.id}`}>Decision reason and retained categories</Label>
          <Textarea
            id={`reason-${request.id}`}
            minLength={10}
            maxLength={2000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <Label htmlFor={`review-${request.id}`}>Review date for justified retention, UTC</Label>
          <Input
            id={`review-${request.id}`}
            type="date"
            value={reviewAt}
            onChange={(e) => setReviewAt(e.target.value)}
          />
          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              className="mt-1 size-4"
              checked={reviewed}
              onChange={(e) => setReviewed(e.target.checked)}
            />
            <span>
              I reviewed custody, the personal-data inventory, free text, external copies and the
              reason for any retention. I will communicate the decision to the requester.
            </span>
          </label>
          <div className="flex flex-wrap gap-3">
            <Button
              disabled={
                pending ||
                !reviewed ||
                reason.trim().length < 10 ||
                row.activeCustody > 0 ||
                (request.kind === "erasure" && row.conflictingContactLinks > 0)
              }
              onClick={() => decide(request.kind === "closure" ? "close" : "approveErasure")}
            >
              {request.kind === "closure" ? "Close account" : "Approve owner erasure job"}
            </Button>
            <Button
              variant="outline"
              disabled={pending || !reviewed || !reviewAt || reason.trim().length < 10}
              onClick={() => decide("retain")}
            >
              Record justified retention
            </Button>
          </div>
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
        </>
      )}
    </article>
  );
}
