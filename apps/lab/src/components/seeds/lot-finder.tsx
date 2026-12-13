import { useForm } from "@tanstack/react-form";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link, useHydrated } from "@tanstack/react-router";
import { useId, useState } from "react";
import { z } from "zod";

import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";

import { SEED_FINDER_OVERFLOW, seedFinderInput } from "../../modules/seeds/core/models/finder.ts";
import type { SeedFinderInput } from "../../modules/seeds/core/models/finder.ts";
import { seedFinderQuery } from "../../modules/seeds/presentation/seeds-finder-query.ts";
import type { SeedFinderResult } from "../../modules/seeds/presentation/seeds-finder-query.ts";
import { exportSeedLots } from "../../modules/seeds/presentation/seeds-finder.functions.ts";
import type { SeedOverview, SeedQueryScope } from "../../modules/seeds/presentation/seeds-query.ts";
import { DataTable } from "../data-table.tsx";
import type { DataColumn } from "../data-table.tsx";

type Lot = SeedFinderResult["lots"][number];
const columns: DataColumn<Lot>[] = [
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
    value: (lot) => lot.genotype?.name ?? "Unassigned",
    render: (lot) =>
      lot.genotype ? (
        <Link
          to="/seeds/genotypes/$code"
          params={{ code: lot.genotype.code }}
          className="text-primary underline underline-offset-4"
        >
          {lot.genotype.name}
        </Link>
      ) : (
        "Unassigned"
      ),
  },
  { id: "trial", label: "Trial", value: (lot) => lot.originTrial ?? "Unknown" },
  { id: "year", label: "Year", value: (lot) => lot.originYear ?? "Unknown" },
  { id: "site", label: "Site", value: (lot) => lot.originSite ?? "Unknown" },
  { id: "plot", label: "Plot", value: (lot) => lot.originPlot ?? "Unknown" },
  {
    id: "replicate",
    label: "Replicate",
    value: (lot) => lot.originReplicate ?? "Unknown",
  },
  {
    id: "storage",
    label: "Storage",
    value: (lot) => lot.storage.join("; ") || "No packets",
  },
  { id: "lifecycle", label: "Lifecycle", value: (lot) => lot.lifecycle },
  {
    id: "stock",
    label: "Stock attention",
    value: (lot) => lot.stock.replaceAll("_", " "),
  },
  {
    id: "balance",
    label: "Stock balance",
    value: (lot) => (lot.balance === null ? "Unknown" : `${lot.balance} ${lot.stockUnit ?? ""}`),
  },
];

const observationSelection = z.tuple([z.string(), z.string()]);
function observationUnit(key: string) {
  try {
    const [kind, unit] = z.tuple([z.string(), z.string().nullable()]).parse(JSON.parse(key));
    return `${unit === null ? "no unit" : unit === "" ? "empty unit" : unit} (${kind})`;
  } catch {
    return "unit unavailable";
  }
}
function unavailableObservation(value: string) {
  try {
    return `Selected observation unavailable · ${observationUnit(observationSelection.parse(JSON.parse(value))[1])}`;
  } catch {
    return "Selected observation unavailable";
  }
}

interface FinderProps {
  initialOverflow?: boolean;
  queryScope: SeedQueryScope;
  filters: SeedFinderInput;
  genotypes: SeedOverview["genotypes"];
  onChange: (filters: SeedFinderInput) => Promise<unknown>;
}
const emptyResult: SeedFinderResult = {
  lots: [],
  options: { observations: [], trials: [], years: [], sites: [], places: [] },
};
export function SeedLotFinder(props: FinderProps) {
  return props.initialOverflow ? (
    <FinderForm {...props} data={emptyResult} overflow />
  ) : (
    <FinderResults {...props} />
  );
}
function FinderResults(props: FinderProps) {
  const result = useSuspenseQuery(seedFinderQuery(props.queryScope, props.filters));
  if (result.error && result.error.message !== SEED_FINDER_OVERFLOW) throw result.error;
  const overflow = result.error?.message === SEED_FINDER_OVERFLOW;
  return <FinderForm {...props} data={overflow ? emptyResult : result.data} overflow={overflow} />;
}
function FinderForm({
  filters,
  genotypes,
  onChange,
  data,
  overflow = false,
}: FinderProps & { data: SeedFinderResult; overflow?: boolean }) {
  const id = useId();
  const ready = useHydrated();
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const form = useForm({
    defaultValues: {
      q: filters.q ?? "",
      genotype: filters.genotype ?? "",
      trial: filters.trial ?? "",
      year: filters.year?.toString() ?? "",
      site: filters.site ?? "",
      place: filters.place ?? "",
      stock: filters.stock === "all" ? "" : (filters.stock ?? ""),
      lifecycle: filters.lifecycle ?? "",
      observation: filters.observation
        ? JSON.stringify([filters.observation.typeId, filters.observation.compatibilityKey])
        : "",
      minimum: filters.observation?.min ?? "",
      maximum: filters.observation?.max ?? "",
    },
    onSubmit: async ({ value }) => {
      setError("");
      try {
        if (!value.observation && (value.minimum || value.maximum))
          throw new Error("Choose an observation before setting its range");
        const selection = value.observation
          ? observationSelection.parse(JSON.parse(value.observation))
          : undefined;
        await onChange(
          seedFinderInput.parse({
            q: value.q || undefined,
            genotype: value.genotype || undefined,
            trial: value.trial || undefined,
            year: value.year === "" ? undefined : Number(value.year),
            site: value.site || undefined,
            place: value.place || undefined,
            stock: value.stock || undefined,
            lifecycle: value.lifecycle || undefined,
            observation: selection
              ? {
                  typeId: selection[0],
                  compatibilityKey: selection[1],
                  min: value.minimum || undefined,
                  max: value.maximum || undefined,
                }
              : undefined,
          }),
        );
      } catch {
        setError(
          "Choose a valid observation and decimal range (minimum must not exceed maximum), then retry.",
        );
      }
    },
  });
  const selects = [
    {
      name: "stock",
      label: "Stock attention",
      all: "All stock levels",
      options: [
        { value: "low", label: "Low stock" },
        { value: "used_up", label: "Used up" },
      ],
    },
    {
      name: "lifecycle",
      label: "Lifecycle",
      all: "All lifecycles",
      options: [
        { value: "active", label: "Active" },
        { value: "discarded", label: "Discarded" },
        { value: "quarantined", label: "Quarantined" },
      ],
    },
    {
      name: "genotype",
      label: "Genotype",
      all: "All genotypes",
      options: genotypes.map((g) => ({
        value: g.id,
        label: `${g.code} · ${g.name}`,
      })),
    },
    {
      name: "trial",
      label: "Trial",
      all: "All trials",
      options: data.options.trials.map((trial) => ({
        value: trial,
        label: trial,
      })),
    },
    {
      name: "year",
      label: "Year",
      all: "All years",
      options: data.options.years.map((year) => ({
        value: String(year),
        label: String(year),
      })),
    },
    {
      name: "site",
      label: "Site",
      all: "All sites",
      options: data.options.sites.map((site) => ({ value: site, label: site })),
    },
    {
      name: "place",
      label: "Storage place (exact)",
      all: "All storage places",
      options: data.options.places.map((place) => ({
        value: place.id,
        label: place.name,
      })),
    },
    {
      name: "observation",
      label: "Numeric observation and unit",
      all: "No observation filter",
      options: data.options.observations.map((option) => ({
        value: JSON.stringify([option.typeId, option.compatibilityKey]),
        label: `${option.name} · ${observationUnit(option.compatibilityKey)}`,
      })),
    },
  ] as const;
  return (
    <section
      className="min-w-0 space-y-4 rounded-lg border bg-card p-4 sm:p-6"
      aria-labelledby={`${id}-heading`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={`${id}-heading`}>Find lots</h2>
        <Button
          variant="outline"
          className="transition-none"
          disabled={!ready || exporting || overflow}
          onClick={async () => {
            setExporting(true);
            setError("");
            try {
              const csv = await exportSeedLots({ data: filters });
              const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
              const link = document.createElement("a");
              try {
                link.href = url;
                link.download = "seed-lots.csv";
                link.click();
              } finally {
                URL.revokeObjectURL(url);
              }
            } catch {
              setError("The export could not be prepared. Narrow the filters or retry.");
            } finally {
              setExporting(false);
            }
          }}
        >
          {exporting ? "Preparing export…" : "Export matching lots"}
        </Button>
      </div>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <fieldset disabled={!ready} className="min-w-0 space-y-4">
          <form.Field name="q">
            {(field) => (
              <div className="space-y-2">
                <Label htmlFor={`${id}-q`}>
                  Search genotypes, aliases, lot codes or plot identifiers
                </Label>
                <Input
                  disabled={!ready}
                  id={`${id}-q`}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                  maxLength={200}
                />
              </div>
            )}
          </form.Field>
          <div className="grid min-w-0 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {selects.map((spec) => (
              <form.Field key={spec.name} name={spec.name}>
                {(field) => (
                  <div className="min-w-0 space-y-2">
                    <Label htmlFor={`${id}-${spec.name}`}>{spec.label}</Label>
                    <select
                      disabled={!ready}
                      id={`${id}-${spec.name}`}
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(event) => field.handleChange(event.target.value)}
                      className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <option value="">{spec.all}</option>
                      {field.state.value &&
                        !spec.options.some((option) => option.value === field.state.value) && (
                          <option value={field.state.value}>
                            {spec.name === "observation"
                              ? unavailableObservation(field.state.value)
                              : "Selected value unavailable"}
                          </option>
                        )}
                      {spec.options.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </form.Field>
            ))}
          </div>
          <fieldset className="grid gap-4 sm:grid-cols-2">
            <legend className="mb-2 text-sm text-muted-foreground">
              Current numeric observation range (inclusive; unit shown above)
            </legend>
            {(
              [
                { name: "minimum", label: "Minimum" },
                { name: "maximum", label: "Maximum" },
              ] as const
            ).map((spec) => (
              <form.Field key={spec.name} name={spec.name}>
                {(field) => (
                  <div className="space-y-2">
                    <Label htmlFor={`${id}-${spec.name}`}>{spec.label}</Label>
                    <Input
                      disabled={!ready}
                      id={`${id}-${spec.name}`}
                      inputMode="decimal"
                      maxLength={32}
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(event) => field.handleChange(event.target.value)}
                    />
                  </div>
                )}
              </form.Field>
            ))}
          </fieldset>

          <div className="flex flex-wrap items-center gap-3">
            <form.Subscribe selector={(state) => state.isSubmitting}>
              {(submitting) => (
                <Button type="submit" className="transition-none" disabled={!ready || submitting}>
                  {submitting ? "Applying…" : "Apply filters"}
                </Button>
              )}
            </form.Subscribe>
            <Button
              type="button"
              className="transition-none"
              disabled={!ready}
              variant="outline"
              onClick={async () => {
                setError("");
                try {
                  await onChange({});
                  form.reset();
                } catch {
                  setError("Filters could not be cleared. Please retry.");
                }
              }}
            >
              Clear filters
            </Button>
            <p className="text-sm text-muted-foreground">Export uses the applied filters.</p>
          </div>
        </fieldset>
      </form>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {overflow ? (
        <p role="alert" className="text-destructive">
          {SEED_FINDER_OVERFLOW}
        </p>
      ) : data.lots.length ? (
        <DataTable
          label="Matching seed lots"
          data={data.lots}
          columns={columns}
          virtual={data.lots.length > 100}
        />
      ) : (
        <output className="block text-sm text-muted-foreground">
          No lots match these filters. Clear filters to see all lots.
        </output>
      )}
    </section>
  );
}
