import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "@repo/ui/components/button";

import { DataTable } from "../../../components/data-table.tsx";
import type { DataColumn } from "../../../components/data-table.tsx";
import { SeedLotFinder } from "../../../components/seeds/lot-finder.tsx";
import { SeedRegistrationDialog } from "../../../components/seeds/registration-dialog.tsx";
import { SeedCollectionDefaultsPanel } from "../../../components/seeds/status-panel.tsx";
import {
  SEED_FINDER_OVERFLOW,
  seedFinderSearch,
} from "../../../modules/seeds/core/models/finder.ts";
import { seedFinderQuery } from "../../../modules/seeds/presentation/seeds-finder-query.ts";
import { seedGenotypesQuery } from "../../../modules/seeds/presentation/seeds-query.ts";
import type { SeedOverview } from "../../../modules/seeds/presentation/seeds-query.ts";
export const Route = createFileRoute("/_protected/seeds/")({
  validateSearch: seedFinderSearch,
  loaderDeps: ({ search }) => search,
  loader: async ({ context, deps }) => {
    const [, finderOverflow] = await Promise.all([
      context.queryClient.ensureQueryData(seedGenotypesQuery(context.seedQueryScope)),
      context.queryClient
        .ensureQueryData(seedFinderQuery(context.seedQueryScope, deps))
        .then(() => false)
        .catch((error) => {
          if (!(error instanceof Error) || error.message !== SEED_FINDER_OVERFLOW) throw error;
          return true;
        }),
    ]);
    return { finderOverflow };
  },
  component: SeedsCollection,
});
const columns: DataColumn<SeedOverview["genotypes"][number]>[] = [
  {
    id: "code",
    label: "Code",
    value: (g) => g.code,
    render: (g) => (
      <Link
        to="/seeds/genotypes/$code"
        params={{ code: g.code }}
        className="font-mono text-primary underline underline-offset-4"
      >
        {g.code}
      </Link>
    ),
  },
  { id: "name", label: "Name", value: (g) => g.name },
  {
    id: "aliases",
    label: "Aliases",
    value: (g) => g.aliases.join(", ") || "—",
  },
  {
    id: "source",
    label: "Source reference",
    value: (g) => g.sourceReference ?? "Unknown",
  },
];
function SeedsCollection() {
  const { seedCollection, seedQueryScope } = Route.useRouteContext();
  const filters = Route.useSearch();
  const { finderOverflow } = Route.useLoaderData();
  const navigate = Route.useNavigate();
  const { data } = useSuspenseQuery(seedGenotypesQuery(seedQueryScope));
  const [action, setAction] = useState<"genotype" | "lot" | null>(null);
  const client = useQueryClient();
  const router = useRouter();
  const onChanged = async () => {
    await client.invalidateQueries({ queryKey: seedQueryScope });
    await router.invalidate();
  };
  return (
    <main className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1>Seeds</h1>
          <p className="text-muted-foreground">{seedCollection.name}</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Button variant="outline" asChild>
            <Link to="/seeds/import">Import seeds</Link>
          </Button>
          <Button variant="outline" onClick={() => setAction("lot")}>
            Register lot
          </Button>
          <Button onClick={() => setAction("genotype")}>New genotype</Button>
        </div>
      </div>
      <section className="space-y-4 rounded-lg border bg-card p-4 sm:p-6">
        <h2>Genotypes</h2>
        {data.length ? (
          <DataTable label="Genotypes" data={data} columns={columns} />
        ) : (
          <p className="text-sm text-muted-foreground">
            Start by registering a genotype, or register a lot as unassigned while its genotype is
            unknown.
          </p>
        )}
      </section>
      <SeedLotFinder
        key={JSON.stringify(filters)}
        queryScope={seedQueryScope}
        initialOverflow={finderOverflow}
        filters={filters}
        genotypes={data}
        onChange={(filters) => navigate({ search: filters, resetScroll: false })}
      />
      <SeedCollectionDefaultsPanel queryScope={seedQueryScope} onChanged={onChanged} />
      {action && (
        <SeedRegistrationDialog
          kind={action}
          genotypes={data}
          close={() => setAction(null)}
          onCreated={async (result) => {
            await client.invalidateQueries({ queryKey: seedQueryScope });
            await router.navigate(
              action === "genotype"
                ? {
                    to: "/seeds/genotypes/$code",
                    params: { code: result.code },
                  }
                : { to: "/seeds/lots/$code", params: { code: result.code } },
            );
          }}
        />
      )}
    </main>
  );
}
