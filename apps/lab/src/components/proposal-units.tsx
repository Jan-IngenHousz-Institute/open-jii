import { Link } from "@tanstack/react-router";

import { Badge } from "@repo/ui/components/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@repo/ui/components/card";

import type { ProposalDetail } from "../modules/equipment/presentation/proposals-query.ts";
import { utcTime } from "./request-dialog.tsx";

export function ProposalUnits({ data }: { data: ProposalDetail }) {
  if (!data.units.length) return null;
  if ("openAccess" in data)
    return (
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Your loan</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {data.units.map((unit) => (
            <div key={unit.id} className="rounded-md border p-3 text-sm">
              <p>
                <span className="font-mono">{unit.tag}</span> · {unit.typeName}
              </p>
              <p>
                {unit.status} · From {utcTime(unit.startsAt)} · Due{" "}
                {unit.expectedEndAt ? utcTime(unit.expectedEndAt) : "indefinite"}
                {unit.endedAt ? ` · Returned ${utcTime(unit.endedAt)}` : ""}
              </p>
            </div>
          ))}
        </CardContent>
      </Card>
    );
  const overdue = data.units.filter((row) => row.overdue);
  return (
    <>
      {overdue.length > 0 && (
        <div aria-live="polite" className="rounded-md border border-destructive p-4 text-sm">
          <strong>{overdue.length} overdue</strong>
          <ul>
            {overdue.map((row) => (
              <li key={row.allocation.id}>
                {row.asset.assetTag} was due{" "}
                {row.allocation.expectedEndAt ? utcTime(row.allocation.expectedEndAt) : ""}
              </li>
            ))}
          </ul>
          <p>Ask for an extension in the conversation below or arrange a return with the team.</p>
        </div>
      )}
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Reserved and checked-out units</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {data.units.map((row) => {
            const returned = data.history.find(
              (event) =>
                event.kind === "returned" && event.payload.allocationId === row.allocation.id,
            );
            return (
              <div key={row.allocation.id} className="space-y-1 rounded-md border p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    className="font-mono underline"
                    to="/assets/$tag"
                    params={{ tag: row.asset.assetTag }}
                  >
                    {row.asset.assetTag}
                  </Link>
                  <span>
                    {row.typeName} · {data.sites.find((site) => site.id === row.siteId)?.name}
                  </span>
                  <Badge variant="secondary">
                    {row.asset.status === "lost"
                      ? "Lost"
                      : row.allocation.status === "ended"
                        ? returned?.payload.condition === "damaged"
                          ? "Returned damaged, under repair"
                          : "Returned"
                        : row.allocation.status === "planned"
                          ? "Reserved"
                          : row.allocation.status === "cancelled"
                            ? "Reservation cancelled"
                            : row.asset.status}
                  </Badge>
                  {row.overdue && <Badge variant="destructive">Overdue</Badge>}
                </div>
                <p className="text-muted-foreground">
                  Activity: {row.activity}
                  {row.asset.lastSeenAt ? ` · Last data ${utcTime(row.asset.lastSeenAt)}` : ""} ·
                  Due{" "}
                  {row.allocation.expectedEndAt
                    ? utcTime(row.allocation.expectedEndAt)
                    : "indefinite"}
                </p>
                {row.faults.map((fault) => (
                  <p key={fault.id}>Fault: {fault.message}</p>
                ))}
              </div>
            );
          })}
        </CardContent>
      </Card>
    </>
  );
}
