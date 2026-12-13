import { useHotkey } from "@tanstack/react-hotkeys";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Fragment, useRef, useState } from "react";

import { Reservations } from "../../../components/reservations.tsx";
import { DeviceSourceLink } from "../../../components/source-links.tsx";
import { Badge } from "../../../components/ui/badge.tsx";
import { Button } from "../../../components/ui/button.tsx";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card.tsx";
import { actionLabels, WorkflowDialog } from "../../../components/workflow-dialog.tsx";
import type { Workflow } from "../../../modules/equipment/core/models/workflow.ts";
import {
  registerQuery,
  timelineQuery,
} from "../../../modules/equipment/presentation/register-query.ts";
import { acceptTelemetryKit } from "../../../modules/telemetry/presentation/telemetry.functions.ts";
export const Route = createFileRoute("/_protected/assets/$tag")({
  loader: async ({ context, params }) => {
    const data = await context.queryClient.ensureQueryData(registerQuery);
    if (!data.assets.some((unit) => unit.assetTag === params.tag)) throw notFound();
    await context.queryClient.ensureQueryData(timelineQuery(params.tag));
  },
  component: Detail,
});
function Detail() {
  const client = useQueryClient();
  const [acceptError, setAcceptError] = useState("");
  const [accepting, setAccepting] = useState(false);
  const { tag } = Route.useParams();
  const { data } = useSuspenseQuery(registerQuery);
  const { data: timeline } = useSuspenseQuery(timelineQuery(tag));
  const unit = data.assets.find((unit) => unit.assetTag === tag);
  const [dialog, setDialog] = useState<{
    action: Workflow["action"];
    errorId?: string;
  } | null>(null);
  useHotkey("A", () => setDialog({ action: "allocate" }), {
    meta: { name: "Allocate asset" },
  });
  useHotkey("R", () => setDialog({ action: "return" }), {
    meta: { name: "Return asset" },
  });
  useHotkey("E", () => setDialog({ action: "reportError" }), {
    meta: { name: "Report error" },
  });
  const scroll = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
    count: timeline.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => 92,
    overscan: 5,
    initialRect: { width: 600, height: 450 },
    getItemKey: (index) => timeline[index].id,
  });
  const { session } = Route.useRouteContext();
  if (!unit) return null;
  const typeFields = data.types.find((type) => type.id === unit.typeId)?.fieldSchema ?? {};
  const secondary: Workflow["action"][] = [
    "move",
    ...(unit.typeKey !== "ambyte" ? ["attach" as const, "detach" as const] : []),
    "maintenance",
    unit.status === "lost" ? "found" : "lost",
    "note",
    ...(Object.keys(typeFields).length ? ["updateFields" as const] : []),
    ...(session.user.role === "admin" ? ["retire" as const] : []),
  ];
  function eventSummary(kind: string, payload: Record<string, unknown>) {
    const text = (key: string) => (typeof payload[key] === "string" ? payload[key] : "");
    if (kind === "allocated")
      return `Checked out${text("personId") ? ` to ${data.people.find((person) => person.id === text("personId"))?.name ?? "a colleague"}` : ""}${text("locationId") ? ` at ${data.locations.find((place) => place.id === text("locationId"))?.name ?? "the selected location"}` : ""}`;
    if (kind === "returned")
      return (
        text("notes") || `Returned${text("condition") ? ` in ${text("condition")} condition` : ""}`
      );
    if (kind === "moved")
      return `Moved to ${data.locations.find((place) => place.id === text("locationId"))?.name ?? "the selected location"}`;
    if (kind === "attached") return `Attached to ${text("parentTag")}`;
    if (kind === "detached") return "Detached from the previous kit";
    if (kind === "type_fields_updated") return "Type-specific values updated";
    if (kind === "registered")
      return text("serialNumber") ? `Serial ${text("serialNumber")}` : "Unit registered";
    return (
      text("resolution") ||
      text("message") ||
      text("reason") ||
      text("notes") ||
      text("status") ||
      ""
    );
  }
  return (
    <main>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">{unit.typeName}</p>
          <h1>{unit.assetTag}</h1>
          <div className="mt-2 flex flex-wrap gap-2">
            <Badge>{unit.status}</Badge>
            <Badge variant="outline">{unit.activity}</Badge>
            {unit.attention.map((item) => (
              <Badge key={item} variant="destructive">
                {item}
              </Badge>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setDialog({ action: "allocate" })}>Allocate</Button>
          <Button variant="outline" onClick={() => setDialog({ action: "return" })}>
            Return
          </Button>
          <Button variant="outline" onClick={() => setDialog({ action: "reportError" })}>
            Report error
          </Button>
        </div>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Identity and custody</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-3 text-sm">
              <dt className="text-muted-foreground">Serial</dt>
              <dd className="font-mono break-all">{unit.serialNumber}</dd>
              <dt className="text-muted-foreground">openJII device</dt>
              <dd>
                <DeviceSourceLink />
              </dd>
              <dt className="text-muted-foreground">Holder</dt>
              <dd>{unit.holder || "—"}</dd>
              <dt className="text-muted-foreground">Project</dt>
              <dd>{unit.project || "—"}</dd>
              <dt className="text-muted-foreground">Location</dt>
              <dd>{unit.location || "—"}</dd>
              <dt className="text-muted-foreground">Expected return</dt>
              <dd>{unit.allocation?.expectedEndAt?.toISOString().slice(0, 10) ?? "—"}</dd>
              <dt className="text-muted-foreground">Firmware</dt>
              <dd>{unit.fwVersion || "—"}</dd>
              <dt className="text-muted-foreground">Last seen</dt>
              <dd>
                {unit.lastSeenAt
                  ? `${unit.lastSeenAt.toISOString().slice(0, 16).replace("T", " ")} UTC`
                  : "Unknown"}
              </dd>
              <dt className="text-muted-foreground">Last user</dt>
              <dd className="break-all">{unit.lastSeenBy || "—"}</dd>
              <dt className="text-muted-foreground">Last position</dt>
              <dd>{unit.lastSeenLat != null ? `${unit.lastSeenLat}, ${unit.lastSeenLon}` : "—"}</dd>
              <dt className="text-muted-foreground">Parent</dt>
              <dd>
                {unit.parentTag ? (
                  <Link className="text-primary" to="/assets/$tag" params={{ tag: unit.parentTag }}>
                    {unit.parentTag}
                  </Link>
                ) : (
                  "Loose unit"
                )}
              </dd>
              <dt className="text-muted-foreground">Home</dt>
              <dd>
                {data.locations.find((place) => place.id === unit.homeLocationId)?.name || "—"}
              </dd>
              <dt className="text-muted-foreground">Hardware</dt>
              <dd>{unit.hwRevision || "—"}</dd>
              <dt className="text-muted-foreground">Supplier</dt>
              <dd>{unit.supplier || "—"}</dd>
              <dt className="text-muted-foreground">Purchased</dt>
              <dd>{unit.purchaseDate || "—"}</dd>
              {Object.entries(typeFields).map(([name, spec]) => (
                <Fragment key={name}>
                  <dt className="text-muted-foreground">{spec.label ?? name}</dt>
                  <dd className="break-words">
                    {unit.fieldValues[name] === undefined
                      ? "—"
                      : typeof unit.fieldValues[name] === "boolean"
                        ? unit.fieldValues[name]
                          ? "Yes"
                          : "No"
                        : String(unit.fieldValues[name])}
                  </dd>
                </Fragment>
              ))}
            </dl>
            {(unit.attachmentsObservedAt || unit.parentObservedAt) && (
              <section className="mt-5 space-y-2 rounded-md border p-3 text-sm">
                <h3 className="font-medium">Observed kit</h3>
                <p className="break-words">
                  {unit.typeKey === "ambyte"
                    ? unit.observedAttachedSerials.join(", ") || "No Ambits reported"
                    : unit.observedParentSerial || "No Ambyte reported"}
                </p>
                {unit.attention.includes("Kit drift") && (
                  <Button
                    size="sm"
                    variant="outline"
                    isLoading={accepting}
                    onClick={async () => {
                      const observedAt =
                        unit.typeKey === "ambyte"
                          ? unit.attachmentsObservedAt
                          : unit.parentObservedAt;
                      if (!observedAt) return;
                      setAccepting(true);
                      setAcceptError("");
                      try {
                        await acceptTelemetryKit({
                          data: {
                            tag: unit.assetTag,
                            observedAt: observedAt.toISOString(),
                          },
                        });
                        await Promise.all([
                          client.invalidateQueries({ queryKey: ["register"] }),
                          client.invalidateQueries({ queryKey: ["timeline"] }),
                        ]);
                      } catch (reason) {
                        setAcceptError(
                          reason instanceof Error ? reason.message : "Could not accept membership",
                        );
                      } finally {
                        setAccepting(false);
                      }
                    }}
                  >
                    Accept from telemetry
                  </Button>
                )}
                {acceptError && (
                  <p role="alert" className="text-destructive">
                    {acceptError}
                  </p>
                )}
              </section>
            )}
            {unit.notes && <p className="mt-4 text-sm whitespace-pre-wrap">{unit.notes}</p>}
            <div className="mt-5 flex flex-wrap gap-2">
              {data.assets
                .filter((child) => child.parentAssetId === unit.id)
                .map((child) => (
                  <Button key={child.id} variant="outline" size="sm" asChild>
                    <Link to="/assets/$tag" params={{ tag: child.assetTag }}>
                      {child.assetTag}
                    </Link>
                  </Button>
                ))}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Open errors</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {unit.openErrors.length === 0 && (
              <p className="text-sm text-muted-foreground">No unresolved errors.</p>
            )}
            {unit.openErrors.map((error) => (
              <div key={error.id} className="space-y-2 rounded-md border p-3">
                <div className="flex items-center gap-2">
                  <Badge variant={error.severity === "info" ? "outline" : "destructive"}>
                    {error.severity}
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    {error.source} · {error.code}
                  </span>
                </div>
                <p className="text-sm">{error.message}</p>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setDialog({ action: "resolveError", errorId: error.id })}
                >
                  Resolve
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
      <Reservations key={unit.id} unit={unit} register={data} />
      <div className="flex flex-wrap gap-2">
        {secondary.map((action) => (
          <Button key={action} variant="outline" size="sm" onClick={() => setDialog({ action })}>
            {actionLabels[action]}
          </Button>
        ))}
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Timeline</CardTitle>
        </CardHeader>
        <CardContent>
          <div ref={scroll} className="h-[450px] overflow-auto">
            <div style={{ height: virtual.getTotalSize(), position: "relative" }}>
              {virtual.getVirtualItems().map((item) => {
                const event = timeline[item.index];
                return (
                  <div
                    key={event.id}
                    ref={virtual.measureElement}
                    data-index={item.index}
                    className="w-full border-b py-3"
                    style={{
                      position: "absolute",
                      transform: `translateY(${item.start}px)`,
                    }}
                  >
                    <p className="text-sm font-medium">{event.kind.replaceAll("_", " ")}</p>
                    <p className="text-xs text-muted-foreground">
                      {`${event.ts.toISOString().slice(0, 16).replace("T", " ")} UTC`} ·{" "}
                      {event.actorName ??
                        (event.actor === "system:openjii"
                          ? "openJII"
                          : event.actor === "system:seed"
                            ? "Demo import"
                            : "Staff member")}
                    </p>
                    <p className="mt-1 text-xs break-words">
                      {eventSummary(event.kind, event.payload)}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </CardContent>
      </Card>
      {dialog && (
        <WorkflowDialog
          key={dialog.action}
          action={dialog.action}
          errorId={dialog.errorId}
          tags={[tag]}
          register={data}
          close={() => setDialog(null)}
        />
      )}
    </main>
  );
}
