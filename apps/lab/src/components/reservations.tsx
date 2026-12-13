import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Button } from "@repo/ui/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@repo/ui/components/card";

import { runTrackedRequest as runRequest } from "../modules/analytics/presentation/tracked-commands.ts";
import { locationLabel } from "../modules/equipment/core/rules/locations.ts";
import type { Register, Unit } from "../modules/equipment/presentation/register-query.ts";
import { RequestDialog, utcTime } from "./request-dialog.tsx";
import { WorkflowDialog } from "./workflow-dialog.tsx";

export function Reservations({ unit, register }: { unit: Unit; register: Register }) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [checkoutId, setCheckoutId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function act(id: string, action: "checkoutReservation" | "cancelReservation") {
    setError("");
    setBusy(true);
    try {
      await runRequest({ data: { id, action } });
      await Promise.all(
        ["requests", "register", "timeline", "capacity", "proposals"].map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Upcoming reservations</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {unit.upcoming.map((row) => {
          const place = register.locations.find((p) => p.id === row.locationId);
          return (
            <div key={row.id} className="space-y-2 rounded-md border p-3 text-sm">
              <p className="font-medium">
                {register.people.find((p) => p.id === row.personId)?.name} ·{" "}
                {register.projects.find((p) => p.id === row.projectId)?.name ?? "No project"}
              </p>
              <p>
                {utcTime(row.startsAt)} –{" "}
                {row.expectedEndAt ? utcTime(row.expectedEndAt) : "Indefinite"}
              </p>
              <p>{place ? locationLabel(place) : ""}</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={busy} onClick={() => setCheckoutId(row.id)}>
                  Check out now
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void act(row.id, "cancelReservation")}
                >
                  Cancel reservation
                </Button>
              </div>
            </div>
          );
        })}
        {!unit.upcoming.length && (
          <p className="text-sm text-muted-foreground">No planned reservations.</p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button variant="outline" onClick={() => setOpen(true)}>
          Reserve this unit
        </Button>
        {checkoutId && (
          <WorkflowDialog
            action="allocate"
            tags={[unit.assetTag]}
            reservationId={checkoutId}
            register={register}
            close={() => setCheckoutId(null)}
          />
        )}
        {open && (
          <RequestDialog
            mode="reserve"
            tag={unit.assetTag}
            register={register}
            close={() => setOpen(false)}
          />
        )}
      </CardContent>
    </Card>
  );
}
