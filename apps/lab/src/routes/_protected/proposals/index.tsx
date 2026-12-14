import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";

import { Button } from "@repo/ui/components/button";

import { DataTable } from "../../../components/data-table.tsx";
import type { DataColumn } from "../../../components/data-table.tsx";
import {
  proposalSettingLabels,
  proposalStatusLabels,
} from "../../../modules/equipment/core/models/proposal.ts";
import { myProposalsQuery } from "../../../modules/equipment/presentation/proposals-query.ts";
export const Route = createFileRoute("/_protected/proposals/")({
  loader: ({ context }) =>
    context.queryClient.fetchQuery(myProposalsQuery(context.session.user.id)),
  component: Proposals,
});
function Proposals() {
  const { session } = Route.useRouteContext();
  const { data } = useSuspenseQuery(myProposalsQuery(session.user.id));
  const columns: DataColumn<(typeof data)[number]>[] = [
    {
      id: "reference",
      label: "Reference",
      value: (row) => row.reference,
      render: (row) => (
        <Link className="font-medium underline" to="/proposals/$id" params={{ id: row.id }}>
          {row.reference}
        </Link>
      ),
    },
    { id: "title", label: "Title", value: (row) => row.title },
    {
      id: "setting",
      label: "Setting",
      value: (row) =>
        `${row.setting ? proposalSettingLabels[row.setting] : "Not set"} · ${row.sites} ${row.sites === 1 ? "site" : "sites"}`,
    },
    {
      id: "dates",
      label: "Loan dates (UTC)",
      value: (row) =>
        row.collectOn && row.returnBy ? `${row.collectOn} to ${row.returnBy}` : "Not set",
    },
    {
      id: "status",
      label: "Status",
      value: (row) => proposalStatusLabels[row.status],
    },
    {
      id: "next",
      label: "Next",
      value: (row) =>
        ({
          draft: "Continue editing",
          submitted: "Waiting for the team",
          changes_requested: "Answer the team's question",
          approved: "View approved kit",
          declined: "Start a new proposal from this one",
          closed: "View return summary",
          cancelled: "View proposal",
        })[row.status],
    },
  ];
  return (
    <main className="ph-no-capture">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1>My proposals</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Describe your experiment and sites. The equipment team reviews the kit with you.
          </p>
        </div>
        <Button asChild>
          <Link to="/proposals/new">New proposal</Link>
        </Button>
      </div>
      {data.length ? (
        <DataTable label="My proposals" data={data} columns={columns} />
      ) : (
        <div className="rounded-md border bg-card p-6">
          <h2>No proposals yet</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Describe the experiment, its sites and what you want to measure. You can change the
            suggested kit before sending it to the team.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Button asChild>
              <Link to="/proposals/new">New proposal</Link>
            </Button>
            <Button variant="outline" asChild>
              <Link to="/how-it-works">How borrowing works</Link>
            </Button>
          </div>
        </div>
      )}
    </main>
  );
}
