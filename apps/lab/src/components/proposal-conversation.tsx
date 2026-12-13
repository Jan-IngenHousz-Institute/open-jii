import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";

import { Button } from "@repo/ui/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@repo/ui/components/card";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";
import { Textarea } from "@repo/ui/components/textarea";

import {
  eventValue,
  returnDateExtension,
} from "../modules/equipment/presentation/proposal-event.ts";
import type { ProposalDetail } from "../modules/equipment/presentation/proposals-query.ts";
import { sendProposalMessage } from "../modules/equipment/presentation/proposals.functions.ts";
import { invalidateProposalReads } from "./proposal-review.tsx";
import { proposalError } from "./proposal-wizard.tsx";
import { utcTime } from "./request-dialog.tsx";

function eventText(event: ProposalDetail["history"][number]) {
  const p = event.payload;
  if (typeof p.summary === "string") return p.summary;
  switch (event.kind) {
    case "proposal_line_added":
      return `Team added ${eventValue(p.quantity)} ${eventValue(p.itemName)} for ${eventValue(p.siteName)}: ${eventValue(p.note)}`;
    case "proposal_approved":
      return p.withChanges ? "Approved with changes" : "Approved as requested";
    case "proposal_cancelled":
      return `${p.cancelRest ? "Undelivered items cancelled. Checked-out units still need to come back" : "Proposal cancelled"}: ${eventValue(p.reason)}`;
    case "proposal_closed":
      return `Proposal closed. Returned: ${Array.isArray(p.returned) ? p.returned.map(eventValue).join(", ") || "none" : "none"}. Damaged: ${Array.isArray(p.damaged) ? p.damaged.map(eventValue).join(", ") || "none" : "none"}. Lost: ${Array.isArray(p.lost) ? p.lost.map(eventValue).join(", ") || "none" : "none"}.`;
    case "allocation_extended":
      return returnDateExtension(p.before, p.after, p.reason);
    case "status_changed":
      return p.status === "lost" ? `Unit marked lost: ${eventValue(p.reason)}` : null;
    case "allocated":
      return "Unit checked out";
    case "returned":
      return `Unit returned, ${eventValue(p.condition)}${p.notes ? `: ${eventValue(p.notes)}` : ""}`;
    case "proposal_consumables_handed_over":
      return `Handed over ${eventValue(p.quantity)} ${eventValue(p.itemName)}`;
    case "proposal_message_posted":
      return p.extensionDate ? `Extension requested to ${eventValue(p.extensionDate)}` : null;
    default:
      return (
        (
          {
            proposal_draft_created: "Draft created",
            proposal_draft_saved: "Draft saved",
            proposal_submitted: "Submitted",
            proposal_resubmitted: "Resubmitted",
            proposal_changes_requested: "Changes requested",
            proposal_declined: "Declined",
            proposal_site_linked: "Site linked to register location",
            reserved: "Unit reserved",
            reservation_cancelled: "Reservation cancelled",
          } as Record<string, string>
        )[event.kind] ?? null
      );
  }
}
export function ProposalConversation({ data, own }: { data: ProposalDetail; own: boolean }) {
  const send = useServerFn(sendProposalMessage);
  const client = useQueryClient();
  const [body, setBody] = useState(""),
    [extension, setExtension] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [messageId, setMessageId] = useState<string | null>(null);
  const entries = [
    ...data.history.map((event) => ({
      id: event.id,
      ts: event.ts,
      event,
      message: null,
    })),
    ...data.messages.map((message) => ({
      id: message.id,
      ts: message.createdAt,
      event: null,
      message,
    })),
  ].sort((a, b) => a.ts.getTime() - b.ts.getTime());
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Conversation</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <ol className="space-y-3">
          {entries.map((entry) => {
            const text = entry.event ? eventText(entry.event) : null;
            if (!entry.message && !text) return null;
            return (
              <li
                key={entry.id}
                className={
                  entry.message ? "rounded-md border p-3 text-sm" : "text-sm text-muted-foreground"
                }
              >
                {entry.message ? (
                  <>
                    <p className="mb-1 font-medium">
                      {(
                        "requester" in entry.message
                          ? entry.message.requester
                          : "requesterUserId" in data.proposal &&
                            entry.message.authorUserId === data.proposal.requesterUserId
                      )
                        ? own
                          ? "You"
                          : entry.message.authorName
                        : "Equipment team"}{" "}
                      · {utcTime(entry.ts)}
                    </p>
                    <p className="break-words whitespace-pre-wrap">{entry.message.body}</p>
                  </>
                ) : (
                  <>
                    <p>
                      {utcTime(entry.ts)} · {text}
                    </p>
                    {entry.event?.kind === "proposal_resubmitted" &&
                      Array.isArray(entry.event.payload.changes) && (
                        <ul className="mt-2 space-y-1">
                          {entry.event.payload.changes.map((change) => (
                            <li key={JSON.stringify(change)} className="break-words">
                              {typeof change === "object" && change && !Array.isArray(change)
                                ? `${eventValue(change.field)}: ${JSON.stringify(change.before)} → ${JSON.stringify(change.after)}`
                                : ""}
                            </li>
                          ))}
                        </ul>
                      )}
                    {entry.event?.kind === "proposal_approved" &&
                      Array.isArray(entry.event.payload.lines) && (
                        <ul>
                          {entry.event.payload.lines.map((line) => (
                            <li key={JSON.stringify(line)}>
                              {typeof line === "object" && line && !Array.isArray(line)
                                ? `${eventValue(line.itemName)}: ${eventValue(line.requested)} requested → ${eventValue(line.approved)} approved${line.note ? ` · ${eventValue(line.note)}` : ""}`
                                : ""}
                            </li>
                          ))}
                        </ul>
                      )}
                  </>
                )}
              </li>
            );
          })}
        </ol>
        {data.proposal.status !== "draft" && (
          <form
            className="space-y-3 border-t pt-4"
            onSubmit={(event) => {
              event.preventDefault();
              const id = messageId ?? crypto.randomUUID();
              setMessageId(id);
              setError("");
              setBusy(true);
              void send({
                data: {
                  id: data.proposal.id,
                  messageId: id,
                  body,
                  extensionDate: extension || null,
                },
              })
                .then(async () => {
                  setBody("");
                  setExtension("");
                  setMessageId(null);
                  await invalidateProposalReads(client);
                })
                .catch((error) => setError(proposalError(error)))
                .finally(() => setBusy(false));
            }}
          >
            <Label htmlFor="proposal-reply">Message</Label>
            <Textarea
              id="proposal-reply"
              required
              disabled={busy}
              maxLength={10000}
              value={body}
              onChange={(event) => {
                setBody(event.target.value);
                setMessageId(null);
              }}
            />
            {own && data.proposal.status === "approved" && (
              <>
                <Label htmlFor="ask-extension">
                  Ask for an extension, optional new return date
                </Label>
                <Input
                  id="ask-extension"
                  type="date"
                  disabled={busy}
                  value={extension}
                  onChange={(event) => {
                    setExtension(event.target.value);
                    setMessageId(null);
                  }}
                />
                <p className="text-sm text-muted-foreground">
                  The team confirms extensions after checking other reservations. Sending a date
                  does not change custody.
                </p>
              </>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <Button disabled={busy || !body.trim()} type="submit">
              Send message
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
