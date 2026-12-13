import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";

import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@repo/ui/components/card";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { Label } from "@repo/ui/components/label";
import { Textarea } from "@repo/ui/components/textarea";

import { LabDialogContent } from "../../../components/dialog-focus.tsx";
import { ProposalConversation } from "../../../components/proposal-conversation.tsx";
import { invalidateProposalReads, ProposalReview } from "../../../components/proposal-review.tsx";
import { ProposalUnits } from "../../../components/proposal-units.tsx";
import { proposalError } from "../../../components/proposal-wizard.tsx";
import {
  proposalSettingLabels,
  proposalStatusLabels,
} from "../../../modules/equipment/core/models/proposal.ts";
import {
  proposalCatalogueQuery,
  proposalQuery,
} from "../../../modules/equipment/presentation/proposals-query.ts";
import {
  cancelProposal,
  copyProposal,
} from "../../../modules/equipment/presentation/proposals.functions.ts";
import { registerQuery } from "../../../modules/equipment/presentation/register-query.ts";
export const Route = createFileRoute("/_protected/proposals/$id")({
  params: { parse: (params) => ({ id: z.uuid().parse(params.id) }) },

  loader: async ({ context, params }) => {
    const data = await context.queryClient.fetchQuery(
      proposalQuery(params.id, context.session.user.id, !context.equipmentEnabled),
    );
    if (
      context.equipmentEnabled &&
      context.session.user.role?.split(",").includes("admin") &&
      data.proposal.status !== "draft"
    )
      await Promise.all([
        context.queryClient.ensureQueryData(registerQuery),
        context.queryClient.ensureQueryData(proposalCatalogueQuery),
      ]);
    return data;
  },
  component: ProposalPage,
});
function ProposalPage() {
  const { id } = Route.useParams();
  const { session, equipmentEnabled } = Route.useRouteContext();
  const { data } = useSuspenseQuery(proposalQuery(id, session.user.id, !equipmentEnabled));
  const client = useQueryClient();
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const { proposal, sites, lines } = data;
  const admin = equipmentEnabled && !!session.user.role?.split(",").includes("admin");
  const open = "openAccess" in data;
  const hasCustody = open
    ? data.units.some((row) => ["active", "ended"].includes(row.status))
    : data.units.some((row) => ["active", "ended"].includes(row.allocation.status));
  const own =
    open || ("requesterUserId" in proposal && proposal.requesterUserId === session.user.id);
  const editable = ["draft", "changes_requested"].includes(proposal.status);
  const raw = proposal.status === "draft" ? proposal.draftState?.answers : undefined;
  return (
    <main>
      <Link className="text-sm underline" to="/proposals">
        My proposals
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1>{raw?.title || proposal.title || "Untitled proposal"}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm">{proposal.reference}</span>
            <Badge variant="secondary">{proposalStatusLabels[proposal.status]}</Badge>
            {proposal.status === "approved" &&
              lines.some(
                (line) =>
                  !line.adminAdded &&
                  line.approvedQuantity !== null &&
                  line.approvedQuantity < line.requestedQuantity,
              ) && <Badge variant="outline">With changes</Badge>}
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            {(raw?.setting || proposal.setting) &&
              proposalSettingLabels[raw?.setting || proposal.setting]}{" "}
            · {raw?.collectOn || proposal.collectOn || "Collection date not set"} to{" "}
            {raw?.returnBy || proposal.returnBy || "return date not set"} UTC
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {own && editable && (
            <Button asChild>
              <Link to="/proposals/new" search={{ draft: id }}>
                Edit proposal
              </Link>
            </Button>
          )}
          {(own || admin) &&
            !proposal.cancelReason &&
            ["draft", "submitted", "changes_requested", "approved"].includes(proposal.status) && (
              <Button variant="outline" onClick={() => setCancelling(true)}>
                {hasCustody ? "Cancel the rest" : "Cancel proposal"}
              </Button>
            )}
          {own && proposal.status === "declined" && (
            <Button
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void copyProposal({ data: { id } })
                  .then((result) =>
                    navigate({
                      to: "/proposals/new",
                      search: { draft: result.id },
                    }),
                  )
                  .catch((error) => setError(proposalError(error)))
                  .finally(() => setBusy(false));
              }}
            >
              Start a new proposal from this one
            </Button>
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {proposal.decisionReason && (
        <p className="rounded-md border p-4 text-sm">Equipment team: {proposal.decisionReason}</p>
      )}
      {proposal.cancelReason && (
        <p className="rounded-md border p-4 text-sm">{proposal.cancelReason}</p>
      )}
      {proposal.status === "submitted" && (
        <p className="text-sm text-muted-foreground">
          The equipment team has your proposal. You can return here to see its decision.
        </p>
      )}
      {proposal.status === "changes_requested" && (
        <p className="rounded-md border p-4 text-sm">
          The team asked for changes. Edit your proposal and review the kit before resubmitting.
        </p>
      )}
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>The experiment</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p>{raw?.aim || proposal.aim || "No aim saved yet"}</p>
          {data.experimentLink ? (
            <a
              className="text-sm underline"
              href={data.experimentLink}
              target="_blank"
              rel="noopener noreferrer"
            >
              openJII experiment
            </a>
          ) : proposal.experimentUrl ? (
            <p className="text-sm break-all">Experiment link: {proposal.experimentUrl}</p>
          ) : null}
          {(raw?.otherMeasurement || proposal.otherMeasurement) && (
            <p className="text-sm">
              Other measurement: {raw?.otherMeasurement || proposal.otherMeasurement}
            </p>
          )}
          {(raw?.text || proposal.text) && (
            <p className="text-sm whitespace-pre-wrap">
              For the team: {raw?.text || proposal.text}
            </p>
          )}
        </CardContent>
      </Card>
      <ProposalUnits data={data} />
      {proposal.status === "draft" ? (
        <p className="text-sm text-muted-foreground">
          This draft has not been submitted. Continue editing to review the sites and suggested kit.
        </p>
      ) : (
        sites.map((site) => (
          <Card key={site.id}>
            <CardHeader>
              <CardTitle>
                <h2>{site.name}</h2>
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                {site.place} · {site.plots} plots or plants, {site.continuousPlots} continuous,{" "}
                {site.spotPeople} people measuring by hand
              </p>
            </CardHeader>
            <CardContent className="space-y-4">
              {lines
                .filter((line) => line.siteId === site.id)
                .map((line) => (
                  <div key={line.id} className="border-b pb-3 text-sm last:border-0">
                    <div className="flex flex-wrap justify-between gap-2">
                      <h3 className={line.requestedQuantity === 0 ? "line-through" : "font-medium"}>
                        {line.itemName}
                        {line.itemKind === "consumable" ? " (consumable)" : ""}
                      </h3>
                      <span>
                        {line.adminAdded ? "Added by team" : "Requested"} {line.requestedQuantity} ·{" "}
                        {line.approvedQuantity === null
                          ? "Decision pending"
                          : `Approved ${line.approvedQuantity}`}
                      </span>
                    </div>
                    <p className="mt-1 text-muted-foreground">
                      Suggested {line.suggestedQuantity}:{" "}
                      {line.ruleReasons.join(" ") ||
                        (line.adminAdded ? "Added by equipment team" : "Added by requester")}
                    </p>
                    {line.researcherReason && (
                      <p className="mt-1">Your reason: {line.researcherReason}</p>
                    )}
                    {line.approvedQuantity !== null && (
                      <p className="mt-1">
                        {line.delivered} of {line.approvedQuantity}{" "}
                        {line.countRole === "ambit"
                          ? "attached to checked-out kits"
                          : line.itemKind === "consumable"
                            ? "handed over"
                            : "delivered"}
                        {"requestId" in line &&
                          typeof line.requestId === "string" &&
                          !!line.requestId &&
                          admin && (
                            <>
                              {" "}
                              ·{" "}
                              <Link
                                to="/requests"
                                search={{
                                  tab: "all",
                                  view: "board",
                                  q: line.requestId,
                                }}
                                className="underline"
                              >
                                Open request
                              </Link>
                            </>
                          )}
                      </p>
                    )}
                    {line.teamNote && <p className="mt-1">Team note: {line.teamNote}</p>}
                  </div>
                ))}
              {proposal.suggestionNotices
                .filter((notice) => notice.siteKey === site.key)
                .map((notice) => (
                  <p key={notice.ruleKey} className="rounded-md border p-3 text-sm">
                    {notice.reason}
                  </p>
                ))}
            </CardContent>
          </Card>
        ))
      )}
      {!open && admin && proposal.status !== "draft" && <ProposalReview data={data} />}
      <ProposalConversation data={data} own={own} />
      <Dialog open={cancelling} onOpenChange={setCancelling}>
        <LabDialogContent>
          <DialogHeader>
            <DialogTitle>
              {hasCustody ? "Cancel the rest of" : "Cancel"} {proposal.reference}?
            </DialogTitle>
            <DialogDescription>
              {hasCustody
                ? "Undelivered requests and reservations will be cancelled. Checked-out units still need to come back."
                : "The proposal stays in your history. Its requests and reservations will be cancelled."}
            </DialogDescription>
          </DialogHeader>
          <Label htmlFor="cancel-proposal-reason">
            {!own ? "Reason, required" : "Reason, optional"}
          </Label>
          <Textarea
            id="cancel-proposal-reason"
            value={reason}
            maxLength={2000}
            onChange={(event) => setReason(event.target.value)}
          />
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setCancelling(false)}>
              Keep proposal
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void cancelProposal({
                  data: { id, version: proposal.version, reason },
                })
                  .then(async () => {
                    await invalidateProposalReads(client);
                    setCancelling(false);
                  })
                  .catch((error) => setError(proposalError(error)))
                  .finally(() => setBusy(false));
              }}
            >
              Cancel proposal
            </Button>
          </DialogFooter>
        </LabDialogContent>
      </Dialog>
    </main>
  );
}
