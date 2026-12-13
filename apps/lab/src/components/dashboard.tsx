import { useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@repo/ui/components/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@repo/ui/components/table";

import { utcTime } from "../components/request-dialog.tsx";
import { assetFilters, statuses } from "../modules/equipment/core/models/workflow.ts";
import { registerQuery } from "../modules/equipment/presentation/register-query.ts";
import { requestsQuery } from "../modules/equipment/presentation/requests-query.ts";
export function Dashboard({
  telemetry,
}: {
  telemetry: { enabled: boolean; message: string | null };
}) {
  const { data } = useSuspenseQuery(registerQuery);
  const { data: board } = useSuspenseQuery(requestsQuery);
  const activity = new Map<string, number>();
  const since = new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10);
  for (const row of data.daily)
    if (row.day >= since) activity.set(row.day, (activity.get(row.day) ?? 0) + row.samples);
  return (
    <main>
      <div>
        <h1>Instrument overview</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {data.assets.length} registered units ·{" "}
          {data.assets.filter((unit) => unit.attention.length > 0).length} need attention
        </p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Requests starting soon</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {board.requests
            .filter((row) => row.startingSoon)
            .map((row) => (
              <div key={row.id} className="flex flex-wrap items-center gap-3 border-b pb-3 text-sm">
                <div className="mr-auto">
                  <p>
                    {data.types.find((type) => type.id === row.typeId)?.name} · {row.delivered}{" "}
                    delivered · {row.remaining} remaining
                  </p>
                  <p className="text-muted-foreground">
                    {data.people.find((person) => person.id === row.requesterPersonId)?.name} ·{" "}
                    {utcTime(row.startsAt)} · {row.status}
                  </p>
                </div>
                <Button size="sm" variant="outline" asChild>
                  <Link
                    to="/requests"
                    search={{
                      tab: row.status === "approved" ? "approved" : "requested",
                      view: "board",
                      q: "",
                    }}
                  >
                    Open request
                  </Link>
                </Button>
              </div>
            ))}
          {!board.requests.some((row) => row.startingSoon) && (
            <p className="text-sm text-muted-foreground">
              No open requests starting within three days.
            </p>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Inventory by type and status</CardTitle>
        </CardHeader>
        <CardContent>
          <Table scrollRegionLabel="Inventory by type and status">
            <TableHeader>
              <TableRow>
                <TableHead>Type</TableHead>
                {statuses.map((status) => (
                  <TableHead key={status}>{status}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.types.map((type) => (
                <TableRow key={type.id}>
                  <TableCell className="font-medium">{type.name}</TableCell>
                  {statuses.map((status) => (
                    <TableCell key={status}>
                      <Link
                        className="text-primary hover:underline"
                        to="/assets"
                        search={assetFilters.parse({ type: type.key, status })}
                      >
                        {
                          data.assets.filter(
                            (unit) => unit.typeId === type.id && unit.status === status,
                          ).length
                        }
                      </Link>
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Needs attention</CardTitle>
          </CardHeader>
          <CardContent className="max-h-[420px] space-y-3 overflow-auto">
            {data.assets
              .filter((unit) => unit.attention.length > 0)
              .map((unit) => (
                <div key={unit.id} className="flex flex-wrap items-center gap-2 border-b pb-3">
                  <Link
                    className="mr-auto font-medium text-primary"
                    to="/assets/$tag"
                    params={{ tag: unit.assetTag }}
                  >
                    {unit.assetTag}
                  </Link>
                  {unit.attention.map((item) => (
                    <Badge key={item} variant="secondary">
                      {item}
                    </Badge>
                  ))}
                </div>
              ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Measurements · last 7 days</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {!telemetry.enabled ? (
              <p className="text-sm text-muted-foreground">{telemetry.message}</p>
            ) : (
              <>
                {[...activity]
                  .sort(([a], [b]) => a.localeCompare(b))
                  .map(([day, count]) => (
                    <div key={day} className="flex items-center justify-between gap-4 text-sm">
                      <span>{day}</span>
                      <span className="font-mono">
                        {count.toLocaleString("en-GB")} measurements
                      </span>
                    </div>
                  ))}
                {activity.size === 0 && (
                  <p className="text-sm text-muted-foreground">
                    No telemetry has been synced for the last seven days.
                  </p>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
