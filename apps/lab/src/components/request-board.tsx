import { HotkeysProvider } from "@tanstack/react-hotkeys";
import { useId, useState } from "react";

import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@repo/ui/components/card";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@repo/ui/components/dialog";

import type { RequestBoard as BoardData } from "../modules/equipment/application/use-cases/read-request-board/read-request-board.server.ts";
import type { RequestCommand } from "../modules/equipment/core/models/request.ts";
import { locationLabel } from "../modules/equipment/core/rules/locations.ts";
import type { Register } from "../modules/equipment/presentation/register-query.ts";
import { LabDialogContent } from "./dialog-focus.tsx";
import { utcTime } from "./request-dialog.tsx";

export type RequestRow = BoardData["requests"][number];
interface Actions {
  busy: boolean;
  command: (input: RequestCommand) => Promise<void>;
  fulfil: (request: RequestRow) => void;
}
const lanes = [
  {
    status: "requested",
    title: "Requested",
    description: "Awaiting a decision",
  },
  {
    status: "approved",
    title: "Approved",
    description: "Ready for checkout, including partial delivery",
  },
  {
    status: "fulfilled",
    title: "Fulfilled",
    description: "All requested units have been checked out",
  },
  {
    status: "declined",
    title: "Declined",
    description: "Request was not approved",
  },
  {
    status: "cancelled",
    title: "Cancelled",
    description: "Remaining request was closed",
  },
] as const;

export function RequestActions({
  request,
  busy,
  command,
  fulfil,
}: Actions & { request: RequestRow }) {
  return (
    <div className="flex flex-wrap gap-2">
      {request.status === "requested" && (
        <>
          <Button
            size="sm"
            disabled={busy}
            onClick={() =>
              void command({
                action: "decideRequest",
                id: request.id,
                decision: "approved",
              })
            }
          >
            Approve
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              void command({
                action: "decideRequest",
                id: request.id,
                decision: "declined",
              })
            }
          >
            Decline
          </Button>
        </>
      )}
      {request.status === "approved" && (
        <Button size="sm" disabled={busy} onClick={() => fulfil(request)}>
          Fulfil
        </Button>
      )}
      {["requested", "approved"].includes(request.status) && (
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() =>
            void command({
              action: "decideRequest",
              id: request.id,
              decision: "cancelled",
            })
          }
        >
          Cancel request
        </Button>
      )}
    </div>
  );
}

export function RequestBoard({
  requests,
  register,
  ...actions
}: Actions & { requests: RequestRow[]; register: Register }) {
  const scope = useId();
  return (
    <section aria-label="Request board" className="space-y-3">
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {requests.length} requests match the current filters. Use the card actions to approve,
        decline, cancel or fulfil requests.
      </p>
      <div className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {lanes.map((lane) => {
          const cards = requests.filter((request) => request.status === lane.status);
          return (
            <section
              key={lane.status}
              aria-labelledby={`${scope}-${lane.status}`}
              className="min-w-0 space-y-3 rounded-xl border bg-muted/30 p-3"
            >
              <div>
                <h2
                  id={`${scope}-${lane.status}`}
                  className="flex items-center justify-between gap-2 text-base font-semibold"
                >
                  {lane.title}
                  <Badge variant="secondary">{cards.length}</Badge>
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">{lane.description}</p>
              </div>
              {cards.map((request) => {
                const type =
                  register.types.find((item) => item.id === request.typeId)?.name ?? "Instrument";
                const person =
                  register.people.find((item) => item.id === request.requesterPersonId)?.name ??
                  "Unknown requester";
                const project = register.projects.find(
                  (item) => item.id === request.projectId,
                )?.name;
                const place = register.locations.find((item) => item.id === request.locationId);
                return (
                  <Card
                    key={request.id}
                    padding="sm"
                    role="article"
                    aria-label={`${request.quantity} × ${type} · ${person}`}
                    data-request-id={request.id}
                    id={`request-${request.id}`}
                    className="scroll-mt-16"
                  >
                    <CardHeader className="px-3">
                      <CardTitle>
                        <h3 className="text-sm">
                          {request.quantity} × {type}
                        </h3>
                      </CardTitle>
                      <p className="text-sm">{person}</p>
                      {request.status === "approved" && request.delivered > 0 && (
                        <Badge variant="outline">Partially fulfilled</Badge>
                      )}
                    </CardHeader>
                    <CardContent className="space-y-3 px-3">
                      <p className="text-sm font-medium">
                        {request.delivered} delivered · {request.remaining} remaining
                      </p>
                      <dl className="space-y-2 text-xs">
                        <div>
                          <dt className="text-muted-foreground">Window (UTC)</dt>
                          <dd>
                            {utcTime(request.startsAt)} – {utcTime(request.endsAt)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">Location</dt>
                          <dd>{place ? locationLabel(place) : "Unknown location"}</dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">Project</dt>
                          <dd>{project ?? "No project"}</dd>
                        </div>
                      </dl>
                      {request.notes && (
                        <p className="text-sm break-words whitespace-pre-wrap text-muted-foreground">
                          {request.notes}
                        </p>
                      )}
                      <RequestActions request={request} {...actions} />
                    </CardContent>
                  </Card>
                );
              })}
              {!cards.length && (
                <p className="py-4 text-sm text-muted-foreground">No matching requests</p>
              )}
            </section>
          );
        })}
      </div>
    </section>
  );
}

export function RequestFlowHelp() {
  const [open, setOpen] = useState(false);
  const scope = useId();
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        How requests work
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <LabDialogContent>
          <HotkeysProvider scope={scope} exclusive>
            <DialogHeader>
              <DialogTitle>From request to checkout</DialogTitle>
              <DialogDescription>
                Requests ask for a quantity of an instrument type. Reservations name a specific
                unit. Authorized register members can approve and fulfil requests.
              </DialogDescription>
            </DialogHeader>
            <ol className="list-decimal space-y-3 pl-5 text-sm">
              <li>
                <strong>Request.</strong> Choose the person, type, quantity, dates and destination.
                Requested cards await a decision.
              </li>
              <li>
                <strong>Approve or decline.</strong> Approval keeps the quantity in capacity
                planning; it does not check out instruments. Capacity is a warning, not a promise
                that every unit is available.
              </li>
              <li>
                <strong>Fulfil by checking out.</strong> Select specific available units and confirm
                custody. A partial checkout stays Approved with the delivered and remaining
                quantities visible.
              </li>
              <li>
                <strong>Complete and return.</strong> The request becomes Fulfilled when its whole
                quantity has been checked out. Use Return on the unit when custody ends; returning
                it does not undo delivery.
              </li>
            </ol>
            <p className="text-sm text-muted-foreground">
              Attached kit children do not increase delivered quantity. Cancel closes the
              undelivered request; existing checkouts still need Return. Declined and cancelled
              requests remain visible in All. Actions are validated on the server; cards cannot be
              dragged to bypass checkout, expiry or conflict checks.
            </p>
            <p className="text-sm text-muted-foreground">
              Use Upcoming reservations for named units. Check out now converts the planned
              reservation into actual custody, including an early checkout when its expanded window
              has no conflict.
            </p>
          </HotkeysProvider>
        </LabDialogContent>
      </Dialog>
    </>
  );
}
