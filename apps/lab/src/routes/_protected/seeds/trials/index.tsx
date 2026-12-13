import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "@repo/ui/components/button";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@repo/ui/components/dialog";

import { DataTable } from "../../../../components/data-table.tsx";
import type { DataColumn } from "../../../../components/data-table.tsx";
import { LabDialogContent } from "../../../../components/dialog-focus.tsx";
import { SeedTrialForm } from "../../../../components/seeds/trial-form.tsx";
import { seedTrialsQuery } from "../../../../modules/seeds/presentation/seeds-trials-query.ts";
export const Route = createFileRoute("/_protected/seeds/trials/")({
  loader: ({ context }) => context.queryClient.fetchQuery(seedTrialsQuery(context.seedQueryScope)),
  component: Trials,
});
function Trials() {
  const { seedQueryScope } = Route.useRouteContext();
  const { data } = useSuspenseQuery(seedTrialsQuery(seedQueryScope));
  const [create, setCreate] = useState(false);
  const client = useQueryClient();
  const router = useRouter();
  const navigate = useNavigate();
  const columns: DataColumn<(typeof data)[number]>[] = [
    {
      id: "code",
      label: "Trial",
      value: (r) => r.code,
      render: (r) => (
        <Link
          to="/seeds/trials/$trialId"
          params={{ trialId: r.id }}
          className="font-medium underline"
        >
          {r.code}
        </Link>
      ),
    },
    { id: "name", label: "Name", value: (r) => r.name },
    { id: "season", label: "Season", value: (r) => r.season },
    { id: "site", label: "Site", value: (r) => r.site },
  ];
  return (
    <main className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2">
          <h1>Trials</h1>
          <p className="text-sm text-muted-foreground">
            Record plots and sowings using packets from this seed collection.
          </p>
        </div>
        <Button onClick={() => setCreate(true)}>Create trial</Button>
      </header>
      {data.length ? (
        <DataTable label="Seed trials" data={data} columns={columns} />
      ) : (
        <p>No trials yet. Create a trial to prepare its sowing drafts.</p>
      )}
      <Dialog open={create} onOpenChange={setCreate}>
        <LabDialogContent>
          <DialogHeader>
            <DialogTitle>Create trial</DialogTitle>
            <DialogDescription>
              Name the trial, season and site. Its plots use the labels printed in the lab.
            </DialogDescription>
          </DialogHeader>
          <SeedTrialForm
            onSaved={async (result) => {
              await client.invalidateQueries({ queryKey: seedQueryScope });
              await router.invalidate({ sync: true });
              setCreate(false);
              await navigate({
                to: "/seeds/trials/$trialId",
                params: { trialId: result.trialId },
              });
            }}
          />
        </LabDialogContent>
      </Dialog>
    </main>
  );
}
