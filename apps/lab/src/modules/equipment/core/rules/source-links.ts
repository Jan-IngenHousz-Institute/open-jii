import { z } from "zod";

const origins = {
  open_jii_prod: { origin: "https://openjii.org", environment: "Production" },
  open_jii_dev: {
    origin: "https://dev.openjii.org",
    environment: "Development",
  },
} as const;
type SourceCatalog = keyof typeof origins;
export type DiscoveryExperimentProvenance = Partial<
  Record<SourceCatalog, { experimentIds: string[]; observedAt: string }>
>;

// Provenance is optional enrichment. Malformed IDs never invalidate fleet facts.
export function experimentId(value: unknown): string | null {
  const parsed = z.uuid().safeParse(value);
  return parsed.success ? parsed.data.toLowerCase() : null;
}
function sourceCatalog(value: string): value is SourceCatalog {
  return value === "open_jii_prod" || value === "open_jii_dev";
}

export function rememberExperiment(
  previous: DiscoveryExperimentProvenance | null,
  catalog: string,
  id: unknown,
  observedAt: string,
): DiscoveryExperimentProvenance | null {
  const validId = experimentId(id);
  const time = Date.parse(observedAt);
  if (!sourceCatalog(catalog) || !validId || !Number.isFinite(time)) return previous;
  const known = previous?.[catalog];
  if (known && time < Date.parse(known.observedAt)) return previous;
  const experimentIds =
    known && time === Date.parse(known.observedAt)
      ? [...new Set([...known.experimentIds, validId])].sort()
      : [validId];
  return {
    ...previous,
    [catalog]: { experimentIds, observedAt: new Date(time).toISOString() },
  };
}

type ExperimentSourceLink =
  | { href: string; environment: string }
  | { reason: "missing" | "ambiguous" };
export function experimentSourceLink(
  provenance: DiscoveryExperimentProvenance | null,
): ExperimentSourceLink {
  const candidates = Object.entries(provenance ?? {}).flatMap(([catalog, value]) =>
    sourceCatalog(catalog)
      ? value.experimentIds.flatMap((id) => {
          const validId = experimentId(id);
          return validId ? [{ ...origins[catalog], id: validId }] : [];
        })
      : [],
  );
  if (!candidates.length) return { reason: "missing" };
  if (candidates.length !== 1) return { reason: "ambiguous" };
  const [{ origin, environment, id }] = candidates;
  return { href: `${origin}/en-US/platform/experiments/${id}`, environment };
}
