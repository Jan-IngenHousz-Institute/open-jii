import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";

import { SeedGenotypeAssignment } from "../../../../components/seeds/genotype-assignment.tsx";
import { SeedLotGenealogy } from "../../../../components/seeds/harvest-panels.tsx";
import { SeedQueueLabelsButton } from "../../../../components/seeds/label-queue.tsx";
import { SeedLotHistory } from "../../../../components/seeds/lot-history.tsx";
import { SeedLotObservations } from "../../../../components/seeds/lot-observations.tsx";
import { SeedLotTrials } from "../../../../components/seeds/lot-trials.tsx";
import { SeedStatusPanel } from "../../../../components/seeds/status-panel.tsx";
import { SeedStockPanel } from "../../../../components/seeds/stock-panel.tsx";
import { SeedStoragePanel } from "../../../../components/seeds/storage-panel.tsx";
import { seedHistorySearch } from "../../../../modules/seeds/core/models/history.ts";
import { seedLotHistoryQuery } from "../../../../modules/seeds/presentation/seeds-history-query.ts";
import { seedLotQuery } from "../../../../modules/seeds/presentation/seeds-query.ts";
export const Route = createFileRoute("/_protected/seeds/lots/$code")({
  validateSearch: seedHistorySearch,
  loader: async ({ context, params }) => {
    const detail = await context.queryClient.ensureQueryData(
      seedLotQuery(context.seedQueryScope, params.code),
    );
    await context.queryClient.ensureQueryData(
      seedLotHistoryQuery(context.seedQueryScope, detail.lot.id),
    );
  },
  component: LotPage,
});
function LotPage() {
  const { code } = Route.useParams();
  const { history } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { seedQueryScope } = Route.useRouteContext();
  const client = useQueryClient();
  const router = useRouter();
  const onChanged = async () => {
    await client.invalidateQueries({ queryKey: seedQueryScope });
    await router.invalidate({ sync: true });
  };
  const {
    data: { lot, packets, genotype, canAssignGenotype },
  } = useSuspenseQuery(seedLotQuery(seedQueryScope, code));
  return (
    <main className="space-y-6">
      <Link to="/seeds" className="text-sm text-primary underline underline-offset-4">
        Seed collection
      </Link>
      <div>
        <h1>Lot {lot.code}</h1>
        <SeedQueueLabelsButton source={{ kind: "lot", id: lot.id }}>
          Queue all packet labels
        </SeedQueueLabelsButton>
        {genotype ? (
          <Link
            to="/seeds/genotypes/$code"
            params={{ code: genotype.code }}
            className="text-primary underline underline-offset-4"
          >
            {genotype.name} · {genotype.code}
          </Link>
        ) : (
          <p className="text-muted-foreground">Genotype unassigned</p>
        )}
        {canAssignGenotype && (
          <SeedGenotypeAssignment
            key={JSON.stringify([seedQueryScope, lot.id])}
            lotId={lot.id}
            queryScope={seedQueryScope}
            onChanged={onChanged}
          />
        )}
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-4 rounded-lg border bg-card p-4 sm:p-6">
          <h2>Origin</h2>
          <dl className="grid grid-cols-[7rem_1fr] gap-3">
            {[
              ["Trial", lot.originTrial],
              ["Year", lot.originYear],
              ["Site", lot.originSite],
              ["Plot", lot.originPlot],
              ["Replicate", lot.originReplicate],
            ].map(([name, value]) => (
              <div className="contents" key={String(name)}>
                <dt className="font-medium">{name}</dt>
                <dd className="break-words whitespace-pre-wrap">{value ?? "Unknown"}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section className="space-y-4 rounded-lg border bg-card p-4 sm:p-6">
          <h2>{packets.length === 1 ? "Packet" : "Packets"}</h2>
          {packets.map((packet) => (
            <div key={packet.id} id={`seed-packet-${packet.id}`} className="scroll-mt-24 space-y-3">
              <h3 className="font-mono text-base">{packet.code}</h3>
              <SeedQueueLabelsButton source={{ kind: "packets", packetIds: [packet.id] }}>
                Queue {packet.code} label
              </SeedQueueLabelsButton>
              <dl className="grid grid-cols-[7rem_1fr] gap-3">
                <dt className="font-medium">Stock</dt>
                <dd>
                  {packet.balance ?? "Unknown"}
                  {packet.balance !== null && ` ${packet.stockUnit}`}
                </dd>
                <dt className="font-medium">Unit</dt>
                <dd>{packet.stockUnit === "grams" ? "Grams" : "Seeds (whole numbers)"}</dd>
                <dt className="font-medium">Storage</dt>
                <dd>{packet.placeId ? "Assigned" : "Not stored"}</dd>
              </dl>
              <p className="text-xs text-muted-foreground">The packet's stock unit is permanent.</p>
            </div>
          ))}
        </section>
      </div>
      <section className="space-y-3 rounded-lg border bg-card p-4 sm:p-6">
        <h2>Agreement</h2>
        <p className="break-words whitespace-pre-wrap">{lot.agreementSummary ?? "Not recorded"}</p>
        {lot.agreementUrl && (
          <a
            href={lot.agreementUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary underline underline-offset-4"
          >
            Open agreement document
          </a>
        )}
      </section>
      {packets.map((packet) => (
        <SeedStockPanel
          key={packet.id}
          packetId={packet.id}
          queryScope={seedQueryScope}
          onChanged={onChanged}
        />
      ))}

      {packets.map((packet) => (
        <SeedStoragePanel
          key={packet.id}
          packetId={packet.id}
          queryScope={seedQueryScope}
          onChanged={onChanged}
        />
      ))}
      <SeedStatusPanel lotId={lot.id} queryScope={seedQueryScope} onChanged={onChanged} />
      <SeedLotObservations lotId={lot.id} queryScope={seedQueryScope} onChanged={onChanged} />
      <SeedLotTrials lotId={lot.id} queryScope={seedQueryScope} onChanged={onChanged} />

      <SeedLotGenealogy
        key={JSON.stringify([seedQueryScope, lot.id])}
        lotId={lot.id}
        queryScope={seedQueryScope}
        onChanged={onChanged}
      />
      <SeedLotHistory
        lotId={lot.id}
        seedQueryScope={seedQueryScope}
        filter={history}
        onFilterChange={(history) => {
          void navigate({
            search: (prev) => ({ ...prev, history }),
            replace: true,
            resetScroll: false,
          });
        }}
      />
    </main>
  );
}
