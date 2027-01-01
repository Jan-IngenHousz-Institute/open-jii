import type { PublicFeatureFieldsFragment } from "@repo/cms/lib/__generated/sdk";
import { isKnownLocale } from "@repo/i18n/config";

/** Only the route determines the sign-in message. Never display callback text or experiment names. */
export function experimentDestination(
  path: string | null | undefined,
): "experiment" | "dashboard" | null {
  if (!path?.startsWith("/")) return null;
  const segments = path.split(/[?#]/, 1)[0].replace(/\/$/, "").slice(1).split("/");
  if (isKnownLocale(segments[0])) segments.shift();
  const [platform, experiments, id, page, dashboard] = segments;
  if (
    platform !== "platform" ||
    experiments !== "experiments" ||
    !id ||
    id === "new" ||
    !segments.every((part) => /^[\w-]+$/.test(part))
  )
    return null;
  return page === "dashboards" && dashboard ? "dashboard" : "experiment";
}

// Editors can feature only experiment overviews and individual dashboards.
// The sign-in message also covers other experiment pages.
const uuid =
  "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}";
const featuredPath = new RegExp(`^/platform/experiments/${uuid}(?:/dashboards/${uuid})?$`);

interface Collection {
  items: (PublicFeatureFieldsFragment | null)[];
}

/**
 * There is no signed-out API for checking visibility. Show only the editor's copy.
 * Editors must remove an entry when its experiment becomes private.
 */
export function readFeaturedExperiments(collection: Collection | null | undefined, locale: string) {
  const seen = new Set<string>();
  const experiments = [];
  for (const entry of collection?.items ?? []) {
    const title = entry?.title?.trim();
    const path = entry?.link?.url?.trim().replace(/\/$/, "");
    if (!entry || !title || !path || !featuredPath.test(path) || seen.has(path)) continue;
    seen.add(path);
    experiments.push({ entry, title, href: `/${locale}${path}` });
    if (experiments.length === 6) break;
  }
  return experiments;
}
