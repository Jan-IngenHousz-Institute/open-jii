import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useState } from "react";

import { SeedQueueLabelsButton } from "../../../../components/seeds/label-queue.tsx";
import { SeedLotsTable } from "../../../../components/seeds/lots-table.tsx";
import { SeedRegistrationDialog } from "../../../../components/seeds/registration-dialog.tsx";
import { Button } from "../../../../components/ui/button.tsx";
import { seedGenotypeQuery } from "../../../../modules/seeds/presentation/seeds-query.ts";
export const Route = createFileRoute("/_protected/seeds/genotypes/$code")({
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(seedGenotypeQuery(context.seedQueryScope, params.code)),
  component: GenotypePage,
});
function GenotypePage() {
  const { code } = Route.useParams();
  const { seedQueryScope } = Route.useRouteContext();
  const {
    data: { genotype, lots },
  } = useSuspenseQuery(seedGenotypeQuery(seedQueryScope, code));
  const [adding, setAdding] = useState(false);
  const client = useQueryClient();
  const router = useRouter();
  return (
    <main className="space-y-6">
      <Link to="/seeds" className="text-sm text-primary underline underline-offset-4">
        Seed collection
      </Link>
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="font-mono text-muted-foreground">{genotype.code}</p>
          <h1>{genotype.name}</h1>
          <SeedQueueLabelsButton source={{ kind: "genotype", id: genotype.id }}>
            Queue genotype labels
          </SeedQueueLabelsButton>
        </div>
        <Button onClick={() => setAdding(true)}>New lot</Button>
      </div>
      <section className="space-y-3 rounded-lg border bg-card p-4 sm:p-6">
        <h2>Genotype details</h2>
        <dl className="grid gap-3 sm:grid-cols-[10rem_1fr]">
          <dt className="font-medium">Aliases</dt>
          <dd>{genotype.aliases.join(", ") || "Not recorded"}</dd>
          <dt className="font-medium">Source reference</dt>
          <dd className="break-words whitespace-pre-wrap">
            {genotype.sourceReference ?? "Unknown"}
          </dd>
        </dl>
      </section>
      <section className="space-y-4 rounded-lg border bg-card p-4 sm:p-6">
        <h2>Lots across trials and years</h2>
        <SeedLotsTable lots={lots} genotypes={[genotype]} />
      </section>
      {adding && (
        <SeedRegistrationDialog
          kind="lot"
          genotypes={[genotype]}
          genotypeId={genotype.id}
          close={() => setAdding(false)}
          onCreated={async (result) => {
            await client.invalidateQueries({ queryKey: seedQueryScope });
            await router.navigate({
              to: "/seeds/lots/$code",
              params: { code: result.code },
            });
          }}
        />
      )}
    </main>
  );
}
