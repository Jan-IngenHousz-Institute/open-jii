import { createAnonymousServerOrpcClient } from "~/lib/server-orpc";

import { LiveNumbers } from "./live-numbers";

/**
 * Fetches the platform's figures. They are public, so the read carries no session and the page stays
 * cacheable. A failed read leaves the section out.
 */
export async function LiveNumbersPanel({ locale }: { locale: string }) {
  const metrics = await createAnonymousServerOrpcClient()
    .metrics.getPublicMetrics()
    .catch(() => null);
  return <LiveNumbers metrics={metrics} locale={locale} />;
}
