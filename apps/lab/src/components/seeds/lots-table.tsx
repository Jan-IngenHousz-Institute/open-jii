import { Link } from "@tanstack/react-router";
import { useMemo } from "react";

import type { SeedOverview } from "../../modules/seeds/presentation/seeds-query.ts";
import type { SeedLotStatus } from "../../modules/seeds/presentation/seeds-status-query.ts";
import { DataTable } from "../data-table.tsx";
import type { DataColumn } from "../data-table.tsx";
import { SeedStatusBadges } from "./status-panel.tsx";
export function SeedLotsTable({
  lots,
  genotypes,
  statuses,
  emptyMessage = "No lots registered yet.",
}: {
  lots: SeedOverview["lots"];
  genotypes: SeedOverview["genotypes"];
  statuses?: SeedLotStatus[];
  emptyMessage?: string;
}) {
  const columns = useMemo<DataColumn<SeedOverview["lots"][number]>[]>(() => {
    const byId = new Map(genotypes.map((genotype) => [genotype.id, genotype]));
    const stock = new Map(statuses?.map((lot) => [lot.id, lot]));
    return [
      {
        id: "code",
        label: "Lot",
        value: (lot) => lot.code,
        render: (lot) => (
          <Link
            to="/seeds/lots/$code"
            params={{ code: lot.code }}
            className="font-mono text-primary underline underline-offset-4"
          >
            {lot.code}
          </Link>
        ),
      },
      {
        id: "genotype",
        label: "Genotype",
        value: (lot) =>
          lot.genotypeId ? (byId.get(lot.genotypeId)?.name ?? "Unknown") : "Unassigned",
        render: (lot) => {
          const genotype = lot.genotypeId ? byId.get(lot.genotypeId) : undefined;
          return genotype ? (
            <Link
              to="/seeds/genotypes/$code"
              params={{ code: genotype.code }}
              className="text-primary underline underline-offset-4"
            >
              {genotype.name}
            </Link>
          ) : (
            "Unassigned"
          );
        },
      },
      ...(statuses
        ? [
            {
              id: "stock",
              label: "Stock",
              sortable: false,
              value: (lot: SeedOverview["lots"][number]) => stock.get(lot.id)?.balance ?? "Unknown",
              render: (lot: SeedOverview["lots"][number]) => {
                const row = stock.get(lot.id);
                return row?.balance !== null && row?.balance !== undefined
                  ? `${row.balance} ${row.unit}`
                  : "Unknown";
              },
            },
            {
              id: "status",
              label: "Status",
              value: (lot: SeedOverview["lots"][number]) =>
                stock.get(lot.id)?.attention ?? "unknown",
              render: (lot: SeedOverview["lots"][number]) => {
                const row = stock.get(lot.id);
                return row ? (
                  <SeedStatusBadges attention={row.attention} lifecycle={row.lifecycle} />
                ) : (
                  "Unknown"
                );
              },
            },
          ]
        : []),
      {
        id: "trial",
        label: "Trial",
        value: (lot) => lot.originTrial ?? "Unknown",
      },
      {
        id: "year",
        label: "Year",
        value: (lot) => lot.originYear ?? "Unknown",
      },
      {
        id: "site",
        label: "Site",
        value: (lot) => lot.originSite ?? "Unknown",
      },
      {
        id: "plot",
        label: "Plot",
        value: (lot) => lot.originPlot ?? "Unknown",
      },
      {
        id: "replicate",
        label: "Replicate",
        value: (lot) => lot.originReplicate ?? "Unknown",
      },
    ];
  }, [genotypes, statuses]);
  return lots.length ? (
    <DataTable label="Seed lots for this genotype" data={lots} columns={columns} />
  ) : (
    <p className="text-sm text-muted-foreground">{emptyMessage}</p>
  );
}
