import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";

import { Button } from "@repo/ui/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@repo/ui/components/card";
import { Checkbox } from "@repo/ui/components/checkbox";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";
import { Textarea } from "@repo/ui/components/textarea";

import type { ReviewProposalInput } from "../modules/equipment/core/models/proposal.ts";
import { loanWindow } from "../modules/equipment/core/rules/proposal-loan.ts";
import { proposalCatalogueQuery } from "../modules/equipment/presentation/proposals-query.ts";
import type { MemberProposalDetail } from "../modules/equipment/presentation/proposals-query.ts";
import { reviewDeploymentProposal } from "../modules/equipment/presentation/proposals.functions.ts";
import { registerQuery } from "../modules/equipment/presentation/register-query.ts";
import { proposalError } from "./proposal-wizard.tsx";
import { Capacity } from "./request-dialog.tsx";

export async function invalidateProposalReads(client: ReturnType<typeof useQueryClient>) {
  await Promise.all(
    ["proposals", "register", "requests", "capacity", "timeline"].map((key) =>
      client.invalidateQueries({ queryKey: [key] }),
    ),
  );
}
const selectClass =
  "h-9 w-full rounded-md border border-muted-foreground bg-background px-3 text-sm";
export function ProposalReview({ data }: { data: MemberProposalDetail }) {
  const { data: register } = useSuspenseQuery(registerQuery);
  const { data: catalogue } = useSuspenseQuery(proposalCatalogueQuery);
  const client = useQueryClient();
  const review = useServerFn(reviewDeploymentProposal);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [reason, setReason] = useState("");
  const [ack, setAck] = useState(false);
  const [edits, setEdits] = useState<
    Record<string, { quantity: string; note: string; tags: string }>
  >({});
  const [projectId, setProjectId] = useState(data.proposal.projectId ?? "");
  const [siteId, setSiteId] = useState(data.sites[0]?.id ?? "");
  const [item, setItem] = useState("");
  const [quantity, setQuantity] = useState("1"),
    [note, setNote] = useState("");
  const [addAck, setAddAck] = useState(false);
  const [extension, setExtension] = useState("");
  const { proposal, lines, sites } = data;
  const window =
    proposal.collectOn && proposal.returnBy
      ? loanWindow(proposal.collectOn, proposal.returnBy)
      : null;
  function edit(line: MemberProposalDetail["lines"][number]) {
    return (
      edits[line.id] ?? {
        quantity: String(line.requestedQuantity),
        note: line.teamNote,
        tags: "",
      }
    );
  }
  async function command(input: ReviewProposalInput) {
    setBusy(true);
    setError("");
    try {
      await review({ data: input });
      await invalidateProposalReads(client);
      return true;
    } catch (reason) {
      setError(proposalError(reason));
      return false;
    } finally {
      setBusy(false);
    }
  }
  const base = { id: proposal.id, version: proposal.version };
  return (
    <section aria-label="Equipment team review" className="space-y-4">
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {proposal.status === "submitted" && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Equipment team review</h2>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="space-y-3">
              <h3 className="font-medium">Link sites to register locations</h3>
              {sites.map((site) => (
                <div
                  key={site.id}
                  className="grid gap-2 rounded-md border p-3 sm:grid-cols-[1fr_2fr_auto]"
                >
                  <Label htmlFor={`site-location-${site.id}`}>{site.name}</Label>
                  <select
                    id={`site-location-${site.id}`}
                    className={selectClass}
                    value={site.locationId ?? ""}
                    disabled={busy}
                    onChange={(event) => {
                      if (event.target.value)
                        void command({
                          ...base,
                          action: "linkSite",
                          siteId: site.id,
                          locationId: event.target.value,
                        });
                    }}
                  >
                    <option value="">Choose a location</option>
                    {register.locations.map((location) => (
                      <option key={location.id} value={location.id}>
                        {location.name} · {location.address}
                      </option>
                    ))}
                  </select>
                  <Button
                    variant="outline"
                    disabled={busy || !!site.locationId}
                    onClick={() =>
                      void command({
                        ...base,
                        action: "linkSite",
                        siteId: site.id,
                        locationId: null,
                      })
                    }
                  >
                    Create from site
                  </Button>
                </div>
              ))}
            </div>
            {!proposal.requesterPersonId && (
              <div className="space-y-2">
                <Label htmlFor="review-project">Project, optional</Label>
                <select
                  id="review-project"
                  className={selectClass}
                  value={projectId}
                  disabled={busy}
                  onChange={(event) => setProjectId(event.target.value)}
                >
                  <option value="">No project</option>
                  {catalogue.projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.name}
                    </option>
                  ))}
                </select>
                <p className="text-sm text-muted-foreground">
                  Approval creates or links the borrower record and associates this project with the
                  loan requests.
                </p>
              </div>
            )}
            <h3 className="font-medium">Decide per line</h3>
            {lines.map((line) => {
              const value = edit(line);
              const update = (change: Partial<typeof value>) =>
                setEdits((previous) => ({
                  ...previous,
                  [line.id]: { ...value, ...change },
                }));
              return (
                <fieldset key={line.id} className="space-y-3 rounded-md border p-3" disabled={busy}>
                  <legend className="px-1 text-sm font-medium">
                    {line.itemName} · {sites.find((site) => site.id === line.siteId)?.name}
                    {line.adminAdded ? " · Added by team" : ""}
                  </legend>
                  <p className="text-sm">
                    {line.adminAdded ? "Team quantity" : "Requested"}: {line.requestedQuantity}
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor={`approve-${line.id}`}>Approve quantity</Label>
                      <Input
                        id={`approve-${line.id}`}
                        type="number"
                        min="0"
                        max="10000"
                        value={value.quantity}
                        onChange={(event) => update({ quantity: event.target.value })}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor={`note-${line.id}`}>
                        Team note
                        {Number(value.quantity) !== line.requestedQuantity
                          ? ", required for this change"
                          : ""}
                      </Label>
                      <Textarea
                        id={`note-${line.id}`}
                        maxLength={2000}
                        value={value.note}
                        onChange={(event) => update({ note: event.target.value })}
                      />
                    </div>
                  </div>
                  {line.countRole === "ambit" ? (
                    <p className="text-sm text-muted-foreground">
                      Rides with the Ambyte kit. Attach units before handover; no separate request.
                    </p>
                  ) : line.typeId && window ? (
                    <>
                      <Capacity
                        typeId={line.typeId}
                        startsAt={window.startsAt.toISOString()}
                        endsAt={window.endsAt.toISOString()}
                      />
                      <Label htmlFor={`tags-${line.id}`}>Name units now, optional</Label>
                      <Input
                        id={`tags-${line.id}`}
                        placeholder="Asset tags, separated by commas"
                        value={value.tags}
                        onChange={(event) => update({ tags: event.target.value })}
                      />
                      <p className="text-xs text-muted-foreground">
                        Leave empty to choose at handover. Only these named units are reserved.
                      </p>
                    </>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      Consumable. Tick off at handover; no request or unit checkout.
                    </p>
                  )}
                </fieldset>
              );
            })}
            <label className="flex items-center gap-2 text-sm" htmlFor="approve-capacity">
              <Checkbox
                id="approve-capacity"
                checked={ack}
                disabled={busy}
                onCheckedChange={(value) => setAck(value === true)}
              />
              Approve despite any short-capacity warning. I will arrange the equipment.
            </label>
            <Button
              disabled={busy}
              onClick={() =>
                void command({
                  ...base,
                  action: "approve",
                  ...(proposal.requesterPersonId ? {} : { projectId: projectId || null }),
                  capacityAcknowledged: ack,
                  lines: lines.map((line) => ({
                    id: line.id,
                    quantity: Number(edit(line).quantity),
                    note: edit(line).note,
                    tags: edit(line)
                      .tags.split(",")
                      .map((tag) => tag.trim())
                      .filter(Boolean),
                  })),
                })
              }
            >
              Approve proposal
            </Button>
            <div className="space-y-3 border-t pt-4">
              <Label htmlFor="proposal-decision-reason">Message to the researcher</Label>
              <Textarea
                id="proposal-decision-reason"
                maxLength={10000}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  disabled={busy || !reason.trim()}
                  onClick={() =>
                    void command({
                      ...base,
                      action: "decide",
                      decision: "changes_requested",
                      reason,
                    })
                  }
                >
                  Request changes
                </Button>
                <Button
                  variant="destructive"
                  disabled={busy || !reason.trim()}
                  onClick={() =>
                    void command({
                      ...base,
                      action: "decide",
                      decision: "declined",
                      reason,
                    })
                  }
                >
                  Decline proposal
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}
      {["submitted", "approved"].includes(proposal.status) && !proposal.cancelReason && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Add line</h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                const [itemKind, itemKey] = item.split(":");
                if (itemKind !== "asset_type" && itemKind !== "consumable") return;
                void command({
                  ...base,
                  action: "addLine",
                  siteId,
                  itemKind,
                  itemKey,
                  quantity: Number(quantity),
                  note,
                  capacityAcknowledged: addAck,
                }).then((saved) => {
                  if (saved) {
                    setNote("");
                    setItem("");
                    setAddAck(false);
                  }
                });
              }}
            >
              <Label htmlFor="add-line-site">Site</Label>
              <select
                required
                id="add-line-site"
                className={selectClass}
                value={siteId}
                onChange={(event) => setSiteId(event.target.value)}
              >
                {sites.map((site) => (
                  <option key={site.id} value={site.id}>
                    {site.name}
                  </option>
                ))}
              </select>
              <Label htmlFor="add-line-item">Item</Label>
              <select
                required
                id="add-line-item"
                className={selectClass}
                value={item}
                onChange={(event) => {
                  setItem(event.target.value);
                  setAddAck(false);
                }}
              >
                <option value="">Choose an item</option>
                {catalogue.types.map((type) => (
                  <option key={type.id} value={`asset_type:${type.key}`}>
                    {type.name}
                  </option>
                ))}
                {catalogue.consumables.map((row) => (
                  <option key={row.key} value={`consumable:${row.key}`}>
                    {row.name} (consumable)
                  </option>
                ))}
              </select>
              <Label htmlFor="add-line-quantity">Quantity</Label>
              <Input
                id="add-line-quantity"
                required
                type="number"
                min="1"
                max="10000"
                value={quantity}
                onChange={(event) => {
                  setQuantity(event.target.value);
                  setAddAck(false);
                }}
              />
              {item.startsWith("asset_type:") && window && (
                <Capacity
                  typeId={
                    catalogue.types.find((type) => `asset_type:${type.key}` === item)?.id ?? ""
                  }
                  startsAt={window.startsAt.toISOString()}
                  endsAt={window.endsAt.toISOString()}
                />
              )}
              <Label htmlFor="add-line-note">Why this line is needed</Label>
              <Textarea
                id="add-line-note"
                required
                maxLength={2000}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
              <label className="flex items-center gap-2 text-sm" htmlFor="add-line-capacity">
                <Checkbox
                  id="add-line-capacity"
                  checked={addAck}
                  disabled={busy}
                  onCheckedChange={(value) => setAddAck(value === true)}
                />
                Add despite any short-capacity warning. I will arrange the equipment.
              </label>
              <p className="text-sm text-muted-foreground">
                {proposal.status === "approved"
                  ? "Tracked items create an approved request now. Ambits ride with the kit. Consumables are ticked off at handover."
                  : "The added line joins this review. Existing requested quantities stay as submitted."}
              </p>
              <Button type="submit" disabled={busy}>
                Add line
              </Button>
            </form>
          </CardContent>
        </Card>
      )}
      {proposal.status === "approved" && (
        <>
          {lines
            .filter((line) => line.itemKind === "consumable" && !!line.approvedQuantity)
            .map((line) => (
              <div
                key={line.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm"
              >
                <span>
                  {line.itemName} · {line.approvedQuantity} ·{" "}
                  {sites.find((site) => site.id === line.siteId)?.name}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy || !!line.handedOverAt || !!proposal.cancelReason}
                  onClick={() =>
                    void command({
                      ...base,
                      action: "handover",
                      lineId: line.id,
                    })
                  }
                >
                  {line.handedOverAt ? "Handed over" : "Record handover"}
                </Button>
              </div>
            ))}
          {data.units.some(
            (row) => row.allocation.status === "active" && row.asset.status !== "lost",
          ) && (
            <form
              className="space-y-3 rounded-md border p-4"
              onSubmit={(event) => {
                event.preventDefault();
                void command({
                  ...base,
                  action: "extend",
                  returnBy: extension,
                  reason,
                });
              }}
            >
              <h2>Extend checked-out units</h2>
              <Label htmlFor="extend-date">New return date</Label>
              <Input
                id="extend-date"
                required
                type="date"
                value={extension}
                onChange={(event) => setExtension(event.target.value)}
              />
              <Label htmlFor="extend-reason">Reason</Label>
              <Textarea
                required
                id="extend-reason"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={2000}
              />
              <Button disabled={busy} type="submit">
                Extend to date
              </Button>
              <p className="text-sm text-muted-foreground">
                Every checked-out unit is checked for reservation conflicts before its return date
                changes.
              </p>
            </form>
          )}
        </>
      )}
    </section>
  );
}
