import { HotkeysProvider } from "@tanstack/react-hotkeys";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { z } from "zod";

import { Button } from "@repo/ui/components/button";
import { Checkbox } from "@repo/ui/components/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { Input } from "@repo/ui/components/input";

import { DataTable } from "../../components/data-table.tsx";
import type { DataColumn } from "../../components/data-table.tsx";
import { EmailPreference } from "../../components/email-preference.tsx";
import { ProposalQueue } from "../../components/proposal-queue.tsx";
import { RequestActions, RequestBoard, RequestFlowHelp } from "../../components/request-board.tsx";
import type { RequestRow } from "../../components/request-board.tsx";
import { Capacity, localInput, RequestDialog, utcTime } from "../../components/request-dialog.tsx";
import { WorkflowDialog } from "../../components/workflow-dialog.tsx";
import { captureAnalytics } from "../../modules/analytics/presentation/analytics-client.ts";
import { runTrackedRequest as runRequest } from "../../modules/analytics/presentation/tracked-commands.ts";
import type { RequestCommand } from "../../modules/equipment/core/models/request.ts";
import { locationLabel } from "../../modules/equipment/core/rules/locations.ts";
import { proposalQueueQuery } from "../../modules/equipment/presentation/proposals-query.ts";
import { registerQuery } from "../../modules/equipment/presentation/register-query.ts";
import type { Register } from "../../modules/equipment/presentation/register-query.ts";
import { requestsQuery } from "../../modules/equipment/presentation/requests-query.ts";
import { isAdministrator } from "../../modules/identity/core/rules/auth-policy.ts";
import { administrationQuery } from "../../modules/identity/presentation/administration-query.ts";

export const Route = createFileRoute("/_protected/requests")({
  validateSearch: z.object({
    tab: z.enum(["proposals", "requested", "approved", "upcoming", "all"]).catch("proposals"),
    view: z.enum(["board", "table"]).catch("board"),
    q: z.string().catch(""),
  }),
  loader: async ({ context }) => {
    // The proposal queue is administration; requests stay ordinary use.
    // fetchQuery refreshes a stale answer instead of reusing it.
    const administration = isAdministrator(context.session.user.role)
      ? await context.queryClient.fetchQuery(administrationQuery(context.session.user.id))
      : null;
    await Promise.all([
      context.queryClient.ensureQueryData(registerQuery),
      context.queryClient.ensureQueryData(requestsQuery),
      administration?.administration
        ? context.queryClient.ensureQueryData(proposalQueueQuery(context.session.user.id))
        : Promise.resolve(),
    ]);
  },
  component: Requests,
});
function Fulfil({
  request,
  register,
  close,
}: {
  request: RequestRow;
  register: Register;
  close: () => void;
}) {
  const scope = useId();
  const [tags, setTags] = useState<string[]>([]);
  const [checkout, setCheckout] = useState(false);
  const delivered = new Set(
    register.allocations
      .filter((row) => row.requestId === request.id && ["active", "ended"].includes(row.status))
      .map((row) => row.assetId),
  );
  const candidates = register.assets.filter(
    (unit) =>
      unit.typeId === request.typeId && unit.status === "available" && !delivered.has(unit.id),
  );
  if (checkout)
    return (
      <WorkflowDialog
        action="allocate"
        tags={tags}
        requestId={request.id}
        register={register}
        prefill={{
          personId: request.requesterPersonId,
          projectId: request.projectId ?? "",
          locationId: request.locationId,
          expectedEndAt: localInput(request.endsAt),
        }}
        close={close}
      />
    );
  return (
    <HotkeysProvider scope={scope} exclusive>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Fulfil request</DialogTitle>
            <DialogDescription>
              {request.delivered} delivered · {request.remaining} remaining. Select requested-type
              roots; attached children do not increase delivered quantity.
            </DialogDescription>
          </DialogHeader>
          <Capacity
            typeId={request.typeId}
            startsAt={new Date().toISOString()}
            endsAt={request.endsAt.toISOString()}
            excludeRequestId={request.id}
          />
          <div className="max-h-64 space-y-3 overflow-auto">
            {candidates.map((unit) => (
              <label
                key={unit.id}
                htmlFor={`fulfil-${unit.id}`}
                className="flex items-center gap-2 text-sm"
              >
                <Checkbox
                  id={`fulfil-${unit.id}`}
                  checked={tags.includes(unit.assetTag)}
                  disabled={!tags.includes(unit.assetTag) && tags.length >= request.remaining}
                  onCheckedChange={(checked) =>
                    setTags((previous) =>
                      checked
                        ? [...previous, unit.assetTag]
                        : previous.filter((tag) => tag !== unit.assetTag),
                    )
                  }
                />
                {unit.assetTag} · {unit.serialNumber}
              </label>
            ))}
            {!candidates.length && (
              <p className="text-sm text-muted-foreground">No available units of this type.</p>
            )}
          </div>
          <Button data-attr="checkout" disabled={!tags.length} onClick={() => setCheckout(true)}>
            Continue to checkout ({tags.length})
          </Button>
        </DialogContent>
      </Dialog>
    </HotkeysProvider>
  );
}
function Requests() {
  const { session } = Route.useRouteContext();
  const { data: administration } = useQuery({
    ...administrationQuery(session.user.id),
    enabled: isAdministrator(session.user.role),
  });
  const admin = !!administration?.administration;
  const { data: register } = useSuspenseQuery(registerQuery);
  const { data } = useSuspenseQuery(requestsQuery);
  const client = useQueryClient();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const [dialog, setDialog] = useState<"request" | "reserve" | null>(null);
  const [fulfil, setFulfil] = useState<RequestRow | null>(null);
  const [reservationCheckout, setReservationCheckout] = useState<{
    id: string;
    tag: string;
  } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const command = useCallback(
    async (input: RequestCommand) => {
      setError("");
      setBusy(true);
      try {
        await runRequest({ data: input });
        await Promise.all(
          ["requests", "register", "capacity", "timeline", "proposals"].map((key) =>
            client.invalidateQueries({ queryKey: [key] }),
          ),
        );
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "Could not save");
      } finally {
        setBusy(false);
      }
    },
    [client],
  );
  const columns = useMemo<DataColumn<RequestRow>[]>(
    () => [
      {
        id: "type",
        label: "Requested",
        value: (row) =>
          `${row.quantity} × ${register.types.find((type) => type.id === row.typeId)?.name ?? "Instrument"}`,
      },
      {
        id: "requester",
        label: "Requester",
        value: (row) => register.people.find((p) => p.id === row.requesterPersonId)?.name ?? "",
      },
      {
        id: "project",
        label: "Project",
        value: (row) => register.projects.find((p) => p.id === row.projectId)?.name ?? "—",
      },
      {
        id: "window",
        label: "Window",
        value: (row) => `${utcTime(row.startsAt)} – ${utcTime(row.endsAt)}`,
      },
      {
        id: "location",
        label: "Location",
        value: (row) => {
          const place = register.locations.find((p) => p.id === row.locationId);
          return place ? locationLabel(place) : "";
        },
      },
      {
        id: "delivered",
        label: "Delivered / remaining",
        value: (row) => `${row.delivered} delivered · ${row.remaining} remaining`,
      },
      { id: "status", label: "Status", value: (row) => row.status },
      { id: "notes", label: "Notes", value: (row) => row.notes ?? "" },
      {
        id: "actions",
        label: "Actions",
        value: () => "",
        render: (row) => (
          <RequestActions request={row} busy={busy} command={command} fulfil={setFulfil} />
        ),
      },
    ],
    [register, busy, command],
  );
  const requests = useMemo(
    () =>
      data.requests.filter(
        (row) =>
          (search.tab === "all" ||
            (search.tab === "proposals" && !admin) ||
            row.status === search.tab) &&
          (row.id.toLowerCase().includes(search.q.toLowerCase()) ||
            columns.some((column) =>
              String(column.value(row)).toLowerCase().includes(search.q.toLowerCase()),
            )),
      ),
    [data.requests, search.tab, search.q, columns, admin],
  );
  useEffect(() => {
    if (search.q.trim())
      captureAnalytics("search_used", {
        surface: "requests",
        result_count: requests.length,
      });
  }, [search.q, requests.length]);
  return (
    <main>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1>Requests and reservations</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Request → approve → check out. Track partial delivery until every requested unit has
            been delivered.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <RequestFlowHelp />
          <Button data-attr="request-create" onClick={() => setDialog("request")}>
            Request instruments
          </Button>
          <Button variant="outline" onClick={() => setDialog("reserve")}>
            Reserve a unit
          </Button>
        </div>
      </div>
      <EmailPreference />
      <nav aria-label="Request views" className="flex flex-wrap gap-2">
        {(
          [
            ...(admin ? ["proposals" as const] : []),
            "requested",
            "approved",
            "upcoming",
            "all",
          ] as const
        ).map((tab) => (
          <Button
            key={tab}
            variant={search.tab === tab ? "default" : "outline"}
            size="sm"
            onClick={() => navigate({ search: { ...search, tab } })}
          >
            {tab === "upcoming" ? "Upcoming reservations" : tab[0].toUpperCase() + tab.slice(1)}
          </Button>
        ))}
      </nav>
      {search.tab !== "upcoming" && (
        <fieldset className="flex gap-2">
          <legend className="sr-only">Request layout</legend>
          {(["board", "table"] as const).map((view) => (
            <Button
              key={view}
              variant={search.view === view ? "default" : "outline"}
              size="sm"
              aria-pressed={search.view === view}
              onClick={() => navigate({ search: { ...search, view } })}
            >
              {view === "board" ? "Board" : "Table"}
            </Button>
          ))}
        </fieldset>
      )}
      <Input
        aria-label="Filter requests"
        placeholder="Filter requests…"
        value={search.q}
        onChange={(event) =>
          navigate({
            search: { ...search, q: event.target.value },
            replace: true,
          })
        }
      />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {administration?.message && (
        <p className="text-sm text-muted-foreground">{administration.message}</p>
      )}
      {search.tab === "proposals" && admin ? (
        <div className="ph-no-capture contents">
          <ProposalQueue userId={session.user.id} view={search.view} filter={search.q} />
        </div>
      ) : search.tab === "upcoming" ? (
        <DataTable
          label="Upcoming reservations"
          data={data.reservations.map((row) => ({
            ...row,
            id: row.reservation.id,
          }))}
          filter={search.q}
          columns={[
            {
              id: "tag",
              label: "Unit",
              value: (row) => row.tag,
              render: (row) => (
                <Link className="text-primary" to="/assets/$tag" params={{ tag: row.tag }}>
                  {row.tag}
                </Link>
              ),
            },
            { id: "holder", label: "Holder", value: (row) => row.holder },
            {
              id: "window",
              label: "Window",
              value: (row) =>
                `${utcTime(row.reservation.startsAt)} – ${row.reservation.expectedEndAt ? utcTime(row.reservation.expectedEndAt) : "Indefinite"}`,
            },
            {
              id: "location",
              label: "Location",
              value: (row) => {
                const place = register.locations.find((p) => p.id === row.reservation.locationId);
                return place ? locationLabel(place) : "";
              },
            },
            {
              id: "actions",
              label: "Actions",
              value: () => "",
              render: (row) => (
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => setReservationCheckout({ id: row.id, tag: row.tag })}
                  >
                    Check out now
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => void command({ action: "cancelReservation", id: row.id })}
                  >
                    Cancel reservation
                  </Button>
                </div>
              ),
            },
          ]}
        />
      ) : search.view === "board" ? (
        <RequestBoard
          requests={requests}
          register={register}
          busy={busy}
          command={command}
          fulfil={setFulfil}
        />
      ) : (
        <DataTable label="Equipment requests" data={requests} columns={columns} />
      )}
      {reservationCheckout && (
        <WorkflowDialog
          action="allocate"
          tags={[reservationCheckout.tag]}
          reservationId={reservationCheckout.id}
          register={register}
          close={() => setReservationCheckout(null)}
        />
      )}
      {dialog && <RequestDialog mode={dialog} register={register} close={() => setDialog(null)} />}
      {fulfil && <Fulfil request={fulfil} register={register} close={() => setFulfil(null)} />}
    </main>
  );
}
