import { useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { Badge } from "@repo/ui/components/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@repo/ui/components/card";

import {
  proposalSettingLabels,
  proposalStatusLabels,
} from "../modules/equipment/core/models/proposal.ts";
import { proposalQueueQuery } from "../modules/equipment/presentation/proposals-query.ts";
import type { ProposalQueueRow } from "../modules/equipment/presentation/proposals-query.ts";
import { DataTable } from "./data-table.tsx";
import type { DataColumn } from "./data-table.tsx";

const columns: DataColumn<ProposalQueueRow>[] = [
  {
    id: "reference",
    label: "Proposal",
    value: (row) => `${row.reference} ${row.title}`,
    render: (row) => (
      <Link className="underline" to="/proposals/$id" params={{ id: row.id }}>
        {row.reference} · {row.title}
      </Link>
    ),
  },
  { id: "requester", label: "Requester", value: (row) => row.requester },
  {
    id: "setting",
    label: "Setting and sites",
    value: (row) => `${proposalSettingLabels[row.setting]} · ${row.sites.join(", ")}`,
  },
  {
    id: "dates",
    label: "Loan dates, UTC",
    value: (row) => `${row.collectOn} to ${row.returnBy}`,
  },
  {
    id: "status",
    label: "Status",
    value: (row) => proposalStatusLabels[row.status],
  },
  {
    id: "items",
    label: "Items",
    value: (row) =>
      row.lines
        .map(
          (line) =>
            `${line.name}: ${line.approved === null ? `${line.requested} requested` : `${line.delivered} of ${line.approved} delivered`}${line.kitOnly ? " in kit" : ""}`,
        )
        .join(" · "),
  },
];
export function ProposalQueue({
  userId,
  view,
  filter,
}: {
  userId: string;
  view: "board" | "table";
  filter: string;
}) {
  const { data } = useSuspenseQuery(proposalQueueQuery(userId));
  const rows = data.filter((row) =>
    columns.some((column) =>
      String(column.value(row)).toLowerCase().includes(filter.toLowerCase()),
    ),
  );
  if (view === "table") return <DataTable label="Proposal queue" data={rows} columns={columns} />;
  return (
    <section aria-label="Proposal review board" className="flex gap-4 overflow-x-auto pb-4">
      {(
        ["submitted", "changes_requested", "approved", "declined", "closed", "cancelled"] as const
      ).map((status) => (
        <section key={status} className="w-72 shrink-0 space-y-3 rounded-md bg-muted/40 p-3">
          <h2 className="text-base">
            {proposalStatusLabels[status]}{" "}
            <Badge variant="secondary">{rows.filter((row) => row.status === status).length}</Badge>
          </h2>
          {rows
            .filter((row) => row.status === status)
            .map((row) => (
              <Card key={row.id}>
                <CardHeader className="pb-2">
                  <CardTitle>
                    <Link className="text-sm underline" to="/proposals/$id" params={{ id: row.id }}>
                      {row.reference} · {row.title}
                    </Link>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-sm">
                  <p>{row.requester}</p>
                  <p className="text-muted-foreground">
                    {proposalSettingLabels[row.setting]} · {row.sites.join(", ")}
                  </p>
                  <p>
                    {row.collectOn} to {row.returnBy} UTC
                  </p>
                  <ul>
                    {row.lines.map((line) => (
                      <li key={line.id}>
                        {line.name} ·{" "}
                        {line.approved === null
                          ? `${line.requested} requested`
                          : `${line.delivered} of ${line.approved} delivered`}
                        {line.kitOnly ? " in kit" : ""}
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            ))}
        </section>
      ))}
    </section>
  );
}
