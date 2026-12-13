import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "@repo/ui/components/button";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@repo/ui/components/dialog";

import { seedTrialHarvestsQuery } from "../../modules/seeds/presentation/seeds-harvest-query.ts";
import {
  seedSowingPacketsQuery,
  seedTrialQuery,
} from "../../modules/seeds/presentation/seeds-trials-query.ts";
import type { SeedTrialQueryScope } from "../../modules/seeds/presentation/seeds-trials-query.ts";
import { DataTable } from "../data-table.tsx";
import type { DataColumn } from "../data-table.tsx";
import { LabDialogContent } from "../dialog-focus.tsx";
import { SeedSowingHarvests } from "./harvest-panels.tsx";
import { SeedSowingObservations } from "./lot-observations.tsx";
import { CancelSeedSowing, ConfirmSeedSowings, RemoveSeedDraft } from "./sowing-actions.tsx";
import type { SowingDraftRow } from "./sowing-actions.tsx";
import { SeedSowingDraftForm } from "./sowing-draft-form.tsx";
import { SeedSowingListImport } from "./sowing-list-import.tsx";
import { SeedTrialCsvDownload } from "./trial-csv-download.tsx";
import { SeedTrialForm } from "./trial-form.tsx";
import { SeedMetadataDownload, SeedMetadataHistory } from "./trial-metadata.tsx";
export function SeedTrialPage({
  trialId,
  queryScope,
  onChanged,
}: {
  trialId: string;
  queryScope: SeedTrialQueryScope;
  onChanged: () => Promise<void>;
}) {
  const { data: trial } = useSuspenseQuery(seedTrialQuery(queryScope, trialId));
  const { data: packets } = useSuspenseQuery(seedSowingPacketsQuery(queryScope));
  const harvests = useQuery(seedTrialHarvestsQuery(queryScope, trialId));
  const [editor, setEditor] = useState<string | null>(null);
  const [editTrial, setEditTrial] = useState(false);
  const [observationTarget, setObservationTarget] = useState<{
    trialId: string;
    sowingId: string;
  } | null>(null);
  const activeSowing = observationTarget?.trialId === trialId ? observationTarget.sowingId : null;
  const drafts: SowingDraftRow[] = trial.drafts.map((draft) => {
    const plot = trial.plots.find((p) => p.id === draft.plotId);
    const packet = packets.find((p) => p.id === draft.packetId);
    return {
      ...draft,
      identifier: plot?.identifier ?? "",
      replicate: plot?.replicate ?? "",
      packetLabel: packet ? `${packet.code} / ${packet.lotCode}` : "Packet unavailable",
    };
  });
  const columns: DataColumn<SowingDraftRow>[] = [
    {
      id: "plot",
      label: "Plot label",
      value: (r) => r.identifier,
      render: (r) => <span className="font-mono whitespace-pre-wrap">{r.identifier}</span>,
    },
    {
      id: "replicate",
      label: "Replicate",
      value: (r) => r.replicate,
      render: (r) => <span className="font-mono whitespace-pre-wrap">{r.replicate}</span>,
    },
    { id: "packet", label: "Packet / lot", value: (r) => r.packetLabel },
    {
      id: "amount",
      label: "Amount",
      value: (r) => `${r.amount} ${r.stockUnit}`,
    },
    { id: "date", label: "Sowing date (UTC)", value: (r) => r.sownOn },
    {
      id: "actions",
      label: "Draft actions",
      value: () => "",
      render: (r) => (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => setEditor(r.id)}>
            Edit draft
          </Button>
          <RemoveSeedDraft trialId={trial.id} draft={r} onChanged={onChanged} />
        </div>
      ),
    },
  ];
  return (
    <main className="space-y-6">
      <Link to="/seeds/trials" className="text-sm underline">
        All trials
      </Link>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            {trial.code} · {trial.season} · {trial.site}
          </p>
          <h1>{trial.name}</h1>
          {trial.experimentReference && (
            <p className="text-sm break-all">
              openJII experiment reference: {trial.experimentReference} (not verified)
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <SeedMetadataDownload trialId={trialId} queryScope={queryScope} />
          <Button variant="outline" onClick={() => setEditTrial(true)}>
            Edit trial details
          </Button>
        </div>
      </header>
      <SeedTrialCsvDownload key={JSON.stringify([queryScope, trialId, "csv"])} trialId={trialId} />
      <section className="space-y-3" aria-label="Sowing drafts">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2>Sowing drafts</h2>
          <div className="flex flex-wrap gap-2">
            <SeedSowingListImport
              key={JSON.stringify([queryScope, trial.id])}
              trialId={trial.id}
              onChanged={onChanged}
            />
            <Button onClick={() => setEditor("new")}>Add sowing draft</Button>
          </div>
        </div>
        <p className="text-sm text-muted-foreground">
          Drafts do not withdraw or reserve stock. Select up to 200 drafts to confirm together.
        </p>
        {drafts.length ? (
          <DataTable
            label="Sowing drafts"
            key={drafts.map((d) => `${d.id}:${d.version}`).join()}
            data={drafts}
            columns={columns}
            selection={(selected) => (
              <ConfirmSeedSowings trialId={trial.id} drafts={selected} onChanged={onChanged} />
            )}
          />
        ) : (
          <p>No sowing drafts.</p>
        )}
      </section>
      <section className="space-y-3" aria-label="Confirmed sowings">
        <h2>Confirmed sowings</h2>
        {harvests.error && (
          <p role="alert" className="text-destructive">
            {harvests.error.message}
          </p>
        )}
        {trial.sowings.length ? (
          <ul className="grid gap-3 sm:grid-cols-2">
            {trial.sowings.map(({ sowing, cancellation }) => {
              const plot = trial.plots.find((p) => p.id === sowing.plotId);
              const packet = packets.find((p) => p.id === sowing.packetId);
              return (
                <li key={sowing.id} className="space-y-3 rounded-md border p-4">
                  <h3>
                    Plot <span className="font-mono whitespace-pre-wrap">{plot?.identifier}</span> ·
                    Replicate{" "}
                    <span className="font-mono whitespace-pre-wrap">{plot?.replicate || "—"}</span>
                  </h3>
                  <p className="text-sm">
                    {packet?.code} / {packet?.lotCode} · {sowing.amount} {sowing.stockUnit} ·{" "}
                    {sowing.sownOn} (UTC)
                  </p>
                  {cancellation ? (
                    <p className="text-sm">
                      Sowing cancelled · {cancellation.returnedAmount} {sowing.stockUnit} returned.{" "}
                      {cancellation.reason}
                    </p>
                  ) : (
                    <CancelSeedSowing
                      sowing={sowing}
                      identifier={plot?.identifier ?? ""}
                      onChanged={onChanged}
                    />
                  )}
                  <SeedSowingHarvests
                    key={JSON.stringify([queryScope, sowing.id])}
                    sowingId={sowing.id}
                    cancelled={cancellation !== null}
                    records={(harvests.data ?? []).filter(
                      (row) => row.sourceSowingId === sowing.id,
                    )}
                    onChanged={onChanged}
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-auto max-w-full py-2 text-left whitespace-normal"
                    aria-expanded={activeSowing === sowing.id}
                    aria-controls="sowing-observations-heading"
                    onClick={() =>
                      setObservationTarget(
                        activeSowing === sowing.id ? null : { trialId, sowingId: sowing.id },
                      )
                    }
                  >
                    <span className="min-w-0 break-words">
                      Observations for plot {plot?.identifier} sown {sowing.sownOn}
                    </span>
                  </Button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p>No confirmed sowings.</p>
        )}
        <p className="text-sm text-muted-foreground">
          Cancelled sowings remain in history. To sow a cancelled plot again, add a new draft with
          its exact saved label and replicate.
        </p>
      </section>
      <SeedMetadataHistory trialId={trialId} queryScope={queryScope} />
      {activeSowing && (
        <SeedSowingObservations
          key={activeSowing}
          sowingId={activeSowing}
          queryScope={queryScope}
          onChanged={onChanged}
        />
      )}
      <Dialog
        open={editor !== null}
        onOpenChange={(open) => {
          if (!open) setEditor(null);
        }}
      >
        <LabDialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editor === "new" ? "Add sowing draft" : "Edit sowing draft"}</DialogTitle>
            <DialogDescription>Choose the packet and amount for one plot.</DialogDescription>
          </DialogHeader>
          <SeedSowingDraftForm
            key={editor}
            trial={trial}
            packets={packets}
            draft={trial.drafts.find((d) => d.id === editor)}
            onSaved={async () => {
              await onChanged();
              setEditor(null);
            }}
          />
        </LabDialogContent>
      </Dialog>
      <Dialog open={editTrial} onOpenChange={setEditTrial}>
        <LabDialogContent>
          <DialogHeader>
            <DialogTitle>Edit trial details</DialogTitle>
            <DialogDescription>The permanent trial code stays {trial.code}.</DialogDescription>
          </DialogHeader>
          <SeedTrialForm
            trial={trial}
            onSaved={async () => {
              await onChanged();
              setEditTrial(false);
            }}
          />
        </LabDialogContent>
      </Dialog>
    </main>
  );
}
