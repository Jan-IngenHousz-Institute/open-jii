import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "@repo/ui/components/button";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@repo/ui/components/dialog";

import {
  seedLotGenealogyQuery,
  seedParentLotsQuery,
} from "../../modules/seeds/presentation/seeds-harvest-query.ts";
import type { SeedTrialHarvest } from "../../modules/seeds/presentation/seeds-harvest-query.ts";
import type { SeedQueryScope } from "../../modules/seeds/presentation/seeds-query.ts";
import { LabDialogContent } from "../dialog-focus.tsx";
import { SeedHarvestForm } from "./harvest-form.tsx";
import type { SeedCreationResult } from "./harvest-form.tsx";
import { SeedQueueLabelsButton } from "./label-queue.tsx";
export function SeedSowingHarvests({
  sowingId,
  cancelled,
  records,
  onChanged,
}: {
  sowingId: string;
  cancelled: boolean;
  records: SeedTrialHarvest[];
  onChanged: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <div className="space-y-3 border-t pt-3">
      <Button variant="outline" disabled={cancelled} onClick={() => setOpen(true)}>
        Record harvest
      </Button>
      {cancelled && (
        <p className="text-sm text-muted-foreground">
          Cancelled sowings cannot be harvested. Use the new sowing after resowing.
        </p>
      )}
      {records.length > 0 && (
        <div className="space-y-2">
          <h4 className="font-medium">Harvests</h4>
          {records.map((row) => (
            <div key={row.id} className="space-y-2">
              <p className="text-sm">
                <Link
                  to="/seeds/lots/$code"
                  params={{ code: row.lotCode }}
                  className="text-primary underline"
                >
                  {row.lotCode}
                </Link>{" "}
                · {row.occurredOn} (UTC) ·{" "}
                {row.amount === null ? "Unknown amount" : `${row.amount} ${row.stockUnit}`}
              </p>
              <SeedQueueLabelsButton source={{ kind: "packets", packetIds: [row.packetId] }}>
                Queue label for {row.packetCode}
              </SeedQueueLabelsButton>
            </div>
          ))}
        </div>
      )}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!busy) setOpen(next);
        }}
      >
        <LabDialogContent>
          <DialogHeader>
            <DialogTitle>Record harvest</DialogTitle>
            <DialogDescription>
              Record this picking as a new lot. Later pickings can be recorded separately.
            </DialogDescription>
          </DialogHeader>
          {open && (
            <SeedHarvestForm
              onBusyChange={setBusy}
              sourceSowingId={sowingId}
              onCancel={() => setOpen(false)}
              onSaved={async () => {
                await onChanged();
                setBusy(false);
                setOpen(false);
              }}
            />
          )}
        </LabDialogContent>
      </Dialog>
    </div>
  );
}
export function SeedLotGenealogy({
  lotId,
  queryScope,
  onChanged,
}: {
  lotId: string;
  queryScope: SeedQueryScope;
  onChanged: () => Promise<void>;
}) {
  const genealogy = useQuery(seedLotGenealogyQuery(queryScope, lotId));
  const [createdResult, setCreatedResult] = useState<SeedCreationResult | null>(null);
  const createdLotId = createdResult?.lotId ?? null;
  const created = useQuery({
    ...seedLotGenealogyQuery(queryScope, createdLotId ?? lotId),
    enabled: createdLotId !== null,
  });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const lots = useQuery({ ...seedParentLotsQuery(queryScope), enabled: open });
  const children = new Map<string, { code: string; roles: string[] }>();
  for (const row of genealogy.data?.children ?? []) {
    const child = children.get(row.lotId) ?? { code: row.code, roles: [] };
    child.roles.push(row.role);
    children.set(row.lotId, child);
  }
  return (
    <section
      className="space-y-4 rounded-lg border bg-card p-4 sm:p-6"
      aria-labelledby="lot-genealogy-heading"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="lot-genealogy-heading">Parents and children</h2>
        <Button variant="outline" onClick={() => setOpen(true)}>
          Record cross
        </Button>
      </div>
      {createdLotId !== null && (
        <output className="block text-sm">
          Cross recorded.{" "}
          {created.data ? (
            <Link
              to="/seeds/lots/$code"
              params={{ code: created.data.lot.code }}
              className="text-primary underline"
            >
              Open {created.data.lot.code}
            </Link>
          ) : created.error ? (
            "The new lot is available in the seed collection. Reload to read its code."
          ) : (
            "Loading the new lot…"
          )}
        </output>
      )}
      {createdResult !== null && (
        <SeedQueueLabelsButton
          key={createdResult.packetId}
          source={{ kind: "packets", packetIds: [createdResult.packetId] }}
        >
          Queue cross packet label
        </SeedQueueLabelsButton>
      )}
      {genealogy.error ? (
        <p role="alert" className="text-destructive">
          {genealogy.error.message}
        </p>
      ) : genealogy.isPending ? (
        <p>Loading parent and child lots…</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <h3 className="font-medium">Parents</h3>
            {genealogy.data.parents.length ? (
              genealogy.data.parents.map((parent) => (
                <p key={parent.role}>
                  <span className="capitalize">{parent.role}</span>:{" "}
                  {parent.code ? (
                    <Link
                      to="/seeds/lots/$code"
                      params={{ code: parent.code }}
                      className="text-primary underline"
                    >
                      {parent.code}
                    </Link>
                  ) : (
                    "Unknown"
                  )}
                </p>
              ))
            ) : (
              <p>No parents recorded.</p>
            )}
          </div>
          <div className="space-y-2">
            <h3 className="font-medium">Children</h3>
            {children.size ? (
              [...children].map(([id, child]) => (
                <p key={id}>
                  <Link
                    to="/seeds/lots/$code"
                    params={{ code: child.code }}
                    className="text-primary underline"
                  >
                    {child.code}
                  </Link>{" "}
                  · {child.roles.join(" / ")}
                </p>
              ))
            ) : (
              <p>No children recorded.</p>
            )}
          </div>
        </div>
      )}
      <p className="text-sm text-muted-foreground">
        Parent links are permanent recorded history. This view shows one generation.
      </p>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!busy) setOpen(next);
        }}
      >
        <LabDialogContent>
          <DialogHeader>
            <DialogTitle>Record cross</DialogTitle>
            <DialogDescription>
              Create a new lot with maternal and paternal parent links.
            </DialogDescription>
          </DialogHeader>
          {lots.error ? (
            <p role="alert">{lots.error.message}</p>
          ) : lots.isPending ? (
            <p>Loading available parent lots…</p>
          ) : (
            open && (
              <SeedHarvestForm
                onBusyChange={setBusy}
                maternalLotId={lotId}
                parentLots={lots.data}
                onCancel={() => setOpen(false)}
                onSaved={async (result) => {
                  setCreatedResult(result);
                  await onChanged();
                  setBusy(false);
                  setOpen(false);
                }}
              />
            )
          )}
        </LabDialogContent>
      </Dialog>
    </section>
  );
}
